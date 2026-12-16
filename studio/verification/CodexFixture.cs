using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

// Local stdio peer for exercising Studio's native provider bridge in packaged tests.
internal static class CodexFixture
{
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
    private static readonly object Output = new object();
    private static readonly Dictionary<string, object> Empty = new Dictionary<string, object>();
    private static Dictionary<string, object> Map(object value) { return value as Dictionary<string, object> ?? Empty; }
    private static object Get(Dictionary<string, object> map, string key) { object val; return map.TryGetValue(key, out val) ? val : null; }
    private static Dictionary<string, object> Settings() { return Map(Json.DeserializeObject(File.ReadAllText(Environment.GetEnvironmentVariable("STUDIO_CODEX_FIXTURE")))); }
    private static void Send(object value) { lock (Output) { Console.WriteLine(Json.Serialize(value)); Console.Out.Flush(); } }
    private static void Result(object id, object value) { Send(new { id, result = value }); }
    private static void Event(string method, object payload) { Send(new { method, @params = payload }); }
    private const string ThreadId = "fixture-thread";
    private const string TurnId = "fixture-turn";

    private static void Turn(Dictionary<string, object> request, Dictionary<string, object> config)
    {
        var input = ((object[])request["input"]).Select(Map).ToList();
        string prompt = String.Join("\n", input.Where(i => (string)Get(i, "type") == "text").Select(i => (string)Get(i, "text")));
        string[] images = input.Where(i => (string)Get(i, "type") == "localImage").Select(i => (string)Get(i, "path")).ToArray();
        var schema = Get(request, "outputSchema");
        var props = Map(Get(Map(schema), "properties"));
        string receipt = Get(config, "receipt") as string;
        Event("turn/started", new { threadId = ThreadId, turn = new { id = TurnId, status = "inProgress" } });
        Event("item/started", new { threadId = ThreadId, turnId = TurnId, item = new { id = "fixture-item", type = schema == null ? "imageGeneration" : "reasoning" } });
        if (!String.IsNullOrEmpty(receipt))
        {
            string temporary = receipt + "." + Guid.NewGuid().ToString("N") + ".tmp";
            File.WriteAllText(temporary, Json.Serialize(new { prompt, model = Get(request, "model"), effort = Get(request, "effort"), images, outputSchema = schema }));
            if (File.Exists(receipt)) File.Replace(temporary, receipt, null); else File.Move(temporary, receipt);
        }
        string gate = Get(config, "waitFor") as string;
        while (!String.IsNullOrEmpty(gate) && !File.Exists(gate)) Thread.Sleep(30);
        object item;
        if (schema == null)
        {
            item = new { id = "fixture-image", type = "imageGeneration", status = "completed", generationId = "fixture-generation", savedPath = Get(config, "image"), revisedPrompt = "Fixture artwork" };
        }
        else
        {
            object response = Get(config, "response");
            if (response == null && props.ContainsKey("source"))
                response = new { summary = "Reviewed shader draft.", source = prompt.IndexOf("diagnostic fixture", StringComparison.OrdinalIgnoreCase) >= 0 ? "return invalid_draft_symbol;" : "return float4(color.bgr, color.a);" };
            if (response == null && props.ContainsKey("text"))
                response = new { text = Get(config, "story") ?? new string[] { "Reviewed story draft." } };
            if (response == null) throw new InvalidDataException("Supply the fixture response for this output schema.");
            item = new { id = "fixture-draft", type = "agentMessage", phase = "final_answer", text = Json.Serialize(response) };
        }
        Event("item/completed", new { threadId = ThreadId, turnId = TurnId, item });
        Event("turn/completed", new { threadId = ThreadId, turn = new { id = TurnId, status = "completed" } });
    }

    private static void Main()
    {
        Console.InputEncoding = new UTF8Encoding(false);
        Console.OutputEncoding = new UTF8Encoding(false);
        string line;
        while ((line = Console.ReadLine()) != null)
        {
            var message = Map(Json.DeserializeObject(line));
            object id = Get(message, "id");
            if (id == null) continue;
            try
            {
                var config = Settings();
                switch ((string)Get(message, "method"))
                {
                    case "account/read": Result(id, new { requiresOpenaiAuth = false, account = new { type = "fixture" } }); break;
                    case "model/list":
                        var effort = Get(config, "effort") as string ?? "medium";
                        var model = Get(config, "model") as string ?? "fixture";
                        Result(id, new { data = new[] { new { model, displayName = model, defaultReasoningEffort = effort, isDefault = true, supportedReasoningEfforts = new[] { new { reasoningEffort = effort } } } }, nextCursor = (string)null });
                        break;
                    case "thread/start": Result(id, new { thread = new { id = ThreadId } }); break;
                    case "turn/start":
                        Result(id, new { turn = new { id = TurnId } });
                        Turn(Map(Get(message, "params")), config);
                        break;
                    default: Result(id, new { }); break;
                }
            }
            catch (Exception e)
            {
                Event("turn/completed", new { threadId = ThreadId, turn = new { id = TurnId, status = "failed", error = new { message = e.Message } } });
            }
        }
    }
}
