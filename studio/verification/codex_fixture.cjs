const { execFileSync } = require("node:child_process");
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

function buildFixture() {
  const source = path.join(__dirname, "CodexFixture.cs");
  const digest = createHash("sha256").update(fs.readFileSync(source)).digest("hex").slice(0, 12);
  const folder = path.join(__dirname, "..", ".pack", "verification-provider");
  const target = path.join(folder, "CodexFixture-" + digest + ".exe");
  if (fs.existsSync(target)) return target;
  fs.mkdirSync(folder, { recursive: true });
  const temporary = path.join(folder, randomUUID() + ".exe");
  const compiler = ["Framework64", "Framework"]
    .map(dir => path.join(process.env.WINDIR, "Microsoft.NET", dir, "v4.0.30319", "csc.exe"))
    .find(p => fs.existsSync(p));
  if (!compiler) throw Error("The Windows .NET Framework C# compiler is required for the verification provider.");
  execFileSync(compiler, ["/nologo", "/target:exe", "/r:System.Web.Extensions.dll", "/out:" + temporary, source]);
  try {
    fs.renameSync(temporary, target);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    if (!fs.existsSync(target)) throw error;
  }
  return target;
}

module.exports = { buildFixture };
if (require.main === module) console.log(buildFixture());
