import { useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "./data";
import type {
  AudioTrackCategory,
  AudioTrackConfig,
  GameAudioConfig,
  GameUiDocument,
} from "./gameUiData";
import { Icon } from "./Icon";
import {WorkspaceInspector} from "./WorkspaceInspector";
import "./audio-workspace.css";

export type AudioWorkspaceProps = {
  project: Project;
  value: GameUiDocument;
  onChange: (next: GameUiDocument) => void;
  sounds: string[];
  levels: { id: string; name: string }[];
  onImportSound: () => Promise<string | undefined>;
};

type FilterCategory = "all" | AudioTrackCategory;

type UsageBadge = {
  kind: "room" | "menu";
  label: string;
};

const CATEGORY_OPTIONS: { value: AudioTrackCategory; label: string }[] = [
  { value: "music", label: "Music" },
  { value: "sfx", label: "SFX" },
  { value: "ambience", label: "Ambience" },
  { value: "voice", label: "Voice" },
];

const FILTER_OPTIONS: { value: FilterCategory; label: string }[] = [
  { value: "all", label: "All" },
  ...CATEGORY_OPTIONS,
];

const SCREEN_LABELS: Record<keyof GameUiDocument["screens"], string> = {
  start: "Title Menu",
  pause: "Pause Menu",
  victory: "Victory Menu",
  gameover: "Game Over",
};

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function getAudioConfig(doc: GameUiDocument): GameAudioConfig {
  return {
    musicVolume: clamp01(doc.audio?.musicVolume ?? 0.85),
    sfxVolume: clamp01(doc.audio?.sfxVolume ?? 1),
    roomMusic: doc.audio?.roomMusic ?? {},
    tracks: doc.audio?.tracks ?? [],
  };
}

function fileBasename(filePath: string): string {
  const parts = filePath.replace(/\\/g, "/").split("/");
  return parts[parts.length - 1] || filePath;
}

function defaultLabelFromFile(filePath: string): string {
  const base = fileBasename(filePath).replace(/\.[^.]+$/, "");
  return base.replace(/[_-]+/g, " ").trim() || base;
}

function guessCategory(filePath: string): AudioTrackCategory {
  const lower = filePath.toLowerCase();
  if (/(music|bgm|theme|ost|song|score|boss|overworld|title)/.test(lower)) return "music";
  if (/(ambien|wind|rain|forest|cave|water|drone|env|loop)/.test(lower)) return "ambience";
  if (/(voice|vox|dialog|dialogue|speech|grunt|shout|narrat)/.test(lower)) return "voice";
  return "sfx";
}

function defaultTrackFor(file: string): AudioTrackConfig {
  const category = guessCategory(file);
  return {
    file,
    label: defaultLabelFromFile(file),
    category,
    volume: 1,
    loop: category === "music" || category === "ambience",
  };
}

function resolveAudioUrl(project: Project, file: string): string {
  const direct = project.assetURLs?.[file];
  if (direct) return direct;
  if (/^(https?:|file:|data:|blob:)/i.test(file)) return file;
  const normFile = file.replace(/\\/g, "/").replace(/^\/+/, "");
  const base = (project.path || "").replace(/\\/g, "/").replace(/\/+$/, "");
  const joined = base ? `${base}/${normFile}` : normFile;
  if (/^[a-zA-Z]:\//.test(joined)) {
    return encodeURI(`file:///${joined}`);
  }
  return encodeURI(joined.startsWith("/") ? `file://${joined}` : `file:///${joined}`);
}

export function AudioWorkspace({
  project,
  value,
  onChange,
  sounds,
  levels,
  onImportSound,
}: AudioWorkspaceProps) {
  const audio = getAudioConfig(value);

  const [categoryFilter, setCategoryFilter] = useState<FilterCategory>("all");
  const [search, setSearch] = useState("");
  const [importing, setImporting] = useState(false);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [playingFile, setPlayingFile] = useState<string | null>(null);
  const [playbackError, setPlaybackError] = useState<string | null>(null);

  const audioElRef = useRef<HTMLAudioElement | null>(null);

  function stopPreview() {
    const el = audioElRef.current;
    if (el) {
      el.onended = null;
      el.onerror = null;
      el.pause();
      el.currentTime = 0;
      audioElRef.current = null;
    }
    setPlayingId(null);
    setPlayingFile(null);
  }

  useEffect(() => {
    return () => {
      const el = audioElRef.current;
      if (el) {
        el.onended = null;
        el.onerror = null;
        el.pause();
        audioElRef.current = null;
      }
    };
  }, []);

  function updateAudio(updater: (current: GameAudioConfig) => GameAudioConfig) {
    const nextAudio = updater(getAudioConfig(value));
    onChange({
      ...value,
      audio: nextAudio,
    });
  }

  const mergedTracks = useMemo<AudioTrackConfig[]>(() => {
    const byFile = new Map<string, AudioTrackConfig>();
    for (const track of audio.tracks) {
      if (track.file) {
        byFile.set(track.file, track);
      }
    }
    const orderedFiles: string[] = [];
    const seen = new Set<string>();
    for (const file of sounds) {
      if (file && !seen.has(file)) {
        seen.add(file);
        orderedFiles.push(file);
      }
    }
    for (const track of audio.tracks) {
      if (track.file && !seen.has(track.file)) {
        seen.add(track.file);
        orderedFiles.push(track.file);
      }
    }
    return orderedFiles.map((file) => byFile.get(file) ?? defaultTrackFor(file));
  }, [sounds, audio.tracks]);

  const trackByFile = useMemo(() => {
    const map = new Map<string, AudioTrackConfig>();
    for (const track of mergedTracks) {
      map.set(track.file, track);
    }
    return map;
  }, [mergedTracks]);

  const usageByFile = useMemo(() => {
    const map = new Map<string, UsageBadge[]>();
    const push = (file: string | undefined, badge: UsageBadge) => {
      if (!file) return;
      const list = map.get(file);
      if (list) list.push(badge);
      else map.set(file, [badge]);
    };

    const levelNames = new Map(levels.map((lvl) => [lvl.id, lvl.name || lvl.id]));
    for (const [roomId, wavFile] of Object.entries(audio.roomMusic)) {
      if (wavFile) {
        push(wavFile, {
          kind: "room",
          label: `Room: ${levelNames.get(roomId) ?? roomId}`,
        });
      }
    }

    const screenKeys = Object.keys(SCREEN_LABELS) as (keyof GameUiDocument["screens"])[];
    for (const key of screenKeys) {
      const music = value.screens?.[key]?.music;
      if (music) {
        push(music, {
          kind: "menu",
          label: `Menu: ${SCREEN_LABELS[key]}`,
        });
      }
    }

    return map;
  }, [audio.roomMusic, levels, value.screens]);

  // Keep live audition volume synced when mixer or track sliders move.
  useEffect(() => {
    const el = audioElRef.current;
    if (!el || !playingFile) return;
    const track = trackByFile.get(playingFile);
    const isMusicChannel =
      playingId?.startsWith("room:") ||
      track?.category === "music" ||
      track?.category === "ambience";
    const busVol = isMusicChannel ? audio.musicVolume : audio.sfxVolume;
    const trackVol = track ? clamp01(track.volume) : 1;
    el.volume = clamp01(busVol * trackVol);
  }, [audio.musicVolume, audio.sfxVolume, playingFile, playingId, trackByFile]);

  function togglePreview(previewId: string, file: string, forceLoop?: boolean) {
    if (playingId === previewId) {
      stopPreview();
      return;
    }
    stopPreview();
    setPlaybackError(null);

    const url = resolveAudioUrl(project, file);
    const track = trackByFile.get(file);
    const isMusicChannel =
      forceLoop === true || track?.category === "music" || track?.category === "ambience";
    const busVol = isMusicChannel ? audio.musicVolume : audio.sfxVolume;
    const trackVol = track ? clamp01(track.volume) : 1;

    try {
      const el = new Audio(url);
      el.loop = forceLoop ?? track?.loop ?? false;
      el.volume = clamp01(busVol * trackVol);
      el.onended = () => {
        if (audioElRef.current === el) {
          audioElRef.current = null;
          setPlayingId(null);
          setPlayingFile(null);
        }
      };
      el.onerror = () => {
        if (audioElRef.current === el) {
          audioElRef.current = null;
          setPlayingId(null);
          setPlayingFile(null);
          setPlaybackError(`Could not load audio preview for ${fileBasename(file)}.`);
        }
      };
      audioElRef.current = el;
      setPlayingId(previewId);
      setPlayingFile(file);
      const playPromise = el.play();
      if (playPromise && typeof playPromise.catch === "function") {
        playPromise.catch(() => {
          if (audioElRef.current === el) {
            audioElRef.current = null;
            setPlayingId(null);
            setPlayingFile(null);
            setPlaybackError(`Playback blocked or unsupported format for ${fileBasename(file)}.`);
          }
        });
      }
    } catch {
      setPlaybackError(`Could not play ${fileBasename(file)}.`);
    }
  }

  function upsertTrack(file: string, patch: Partial<AudioTrackConfig>) {
    updateAudio((current) => {
      const idx = current.tracks.findIndex((t) => t.file === file);
      const base = idx >= 0 ? current.tracks[idx] : defaultTrackFor(file);
      const updated: AudioTrackConfig = { ...base, ...patch, file };
      const nextTracks =
        idx >= 0
          ? current.tracks.map((t, i) => (i === idx ? updated : t))
          : [...current.tracks, updated];
      return { ...current, tracks: nextTracks };
    });
  }

  function setRoomMusic(roomId: string, file: string) {
    if (playingId === `room:${roomId}` && !file) {
      stopPreview();
    }
    updateAudio((current) => {
      const nextRoomMusic = { ...current.roomMusic };
      if (file) {
        nextRoomMusic[roomId] = file;
      } else {
        delete nextRoomMusic[roomId];
      }
      return { ...current, roomMusic: nextRoomMusic };
    });
  }

  async function handleImportSound() {
    if (importing) return;
    setImporting(true);
    setPlaybackError(null);
    try {
      const importedFile = await onImportSound();
      if (importedFile) {
        updateAudio((current) => {
          const exists = current.tracks.some((t) => t.file === importedFile);
          if (exists) return current;
          return {
            ...current,
            tracks: [...current.tracks, defaultTrackFor(importedFile)],
          };
        });
      }
    } finally {
      setImporting(false);
    }
  }

  const allWavChoices = useMemo(() => {
    const set = new Set<string>(sounds);
    for (const t of audio.tracks) {
      if (t.file) set.add(t.file);
    }
    for (const wav of Object.values(audio.roomMusic)) {
      if (wav) set.add(wav);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [sounds, audio.tracks, audio.roomMusic]);

  const filteredTracks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return mergedTracks.filter((track) => {
      if (categoryFilter !== "all" && track.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      const haystack = `${track.file} ${track.label ?? ""} ${track.category}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [mergedTracks, categoryFilter, search]);

  const categoryCounts = useMemo(() => {
    const counts: Record<FilterCategory, number> = {
      all: mergedTracks.length,
      music: 0,
      sfx: 0,
      ambience: 0,
      voice: 0,
    };
    for (const track of mergedTracks) {
      counts[track.category] += 1;
    }
    return counts;
  }, [mergedTracks]);

  const assignedRoomCount = useMemo(
    () => levels.filter((lvl) => Boolean(audio.roomMusic[lvl.id])).length,
    [levels, audio.roomMusic],
  );

  return (
    <div className="audio-workspace" aria-label="Audio and Soundscape Studio">
      <div className="audio-workspace-inner">
        {/* Card 1: Master Mixer & Import Header Card */}
        <WorkspaceInspector scope="audio"><section className="audio-card audio-mixer-card" aria-labelledby="audio-mixer-heading">
          <div className="audio-card-head">
            <div className="audio-card-title-group">
              <h2 id="audio-mixer-heading">Mixer</h2>
            </div>
            <div className="audio-header-actions">
              {playingId && (
                <button
                  type="button"
                  className="audio-stop-all"
                  onClick={stopPreview}
                  aria-label="Stop active audio preview"
                >
                  <Icon name="stop" size={14} />
                  Stop preview
                </button>
              )}
              <button
                type="button"
                className="primary audio-import-btn"
                disabled={importing}
                onClick={() => void handleImportSound()}
              >
                <Icon name="upload" size={15} />
                {importing ? "Importing…" : "Import WAV"}
              </button>
            </div>
          </div>

          <div className="audio-mixer-buses">
            <label className="audio-bus-control">
              <div className="audio-bus-label">
                <span>Music volume</span>
                <output className="audio-percent">
                  {Math.round(audio.musicVolume * 100)}%
                </output>
              </div>
              <input
                type="range"
                aria-label="Music volume"
                min={0}
                max={100}
                step={1}
                value={Math.round(audio.musicVolume * 100)}
                onChange={(e) =>
                  updateAudio((current) => ({
                    ...current,
                    musicVolume: clamp01(Number(e.target.value) / 100),
                  }))
                }
              />
            </label>

            <label className="audio-bus-control">
              <div className="audio-bus-label">
                <span>SFX volume</span>
                <output className="audio-percent">
                  {Math.round(audio.sfxVolume * 100)}%
                </output>
              </div>
              <input
                type="range"
                aria-label="SFX volume"
                min={0}
                max={100}
                step={1}
                value={Math.round(audio.sfxVolume * 100)}
                onChange={(e) =>
                  updateAudio((current) => ({
                    ...current,
                    sfxVolume: clamp01(Number(e.target.value) / 100),
                  }))
                }
              />
            </label>
          </div>

          {playbackError && (
            <p className="audio-notice" role="status">
              {playbackError}
            </p>
          )}
        </section></WorkspaceInspector>

        {/* Card 2: Room Soundscapes Card */}
        <section className="audio-card audio-rooms-card" aria-labelledby="audio-rooms-heading">
          <div className="audio-card-head">
            <div className="audio-card-title-group">
              <span className="audio-eyebrow">Room Soundscapes</span>
              <h3 id="audio-rooms-heading">Background Music per Room</h3>
            </div>
            <span className="audio-card-meta">
              {assignedRoomCount} / {levels.length} assigned
            </span>
          </div>

          {levels.length === 0 ? (
            <p className="audio-empty">No rooms in this project yet.</p>
          ) : (
            <ul className="audio-room-list">
              {levels.map((room) => {
                const assignedFile = audio.roomMusic[room.id] ?? "";
                const previewKey = `room:${room.id}`;
                const isPlaying = playingId === previewKey;
                return (
                  <li key={room.id} className="audio-room-row">
                    <div className="audio-room-identity">
                      <strong>{room.name || room.id}</strong>
                      {room.name && room.name !== room.id && (
                        <code className="audio-room-id">{room.id}</code>
                      )}
                    </div>
                    <div className="audio-room-controls">
                      <select
                        aria-label={`Background music for ${room.name || room.id}`}
                        value={assignedFile}
                        onChange={(e) => setRoomMusic(room.id, e.target.value)}
                      >
                        <option value="">None (silent)</option>
                        {allWavChoices.map((wav) => {
                          const meta = trackByFile.get(wav);
                          const display =
                            meta?.label && meta.label !== defaultLabelFromFile(wav)
                              ? `${meta.label} (${fileBasename(wav)})`
                              : fileBasename(wav);
                          return (
                            <option key={wav} value={wav}>
                              {display}
                            </option>
                          );
                        })}
                      </select>
                      <button
                        type="button"
                        className={`audio-play-btn${isPlaying ? " is-playing" : ""}`}
                        disabled={!assignedFile}
                        aria-label={
                          isPlaying
                            ? `Stop music for ${room.name || room.id}`
                            : `Play music for ${room.name || room.id}`
                        }
                        onClick={() => {
                          if (assignedFile) {
                            togglePreview(previewKey, assignedFile, true);
                          }
                        }}
                      >
                        <Icon name={isPlaying ? "stop" : "play"} size={14} />
                        <span>{isPlaying ? "Stop" : "Play"}</span>
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Card 3: Sound Library Deck */}
        <section className="audio-card audio-library-card" aria-labelledby="audio-library-heading">
          <div className="audio-card-head">
            <div className="audio-card-title-group">
              <span className="audio-eyebrow">Sound Library</span>
              <h3 id="audio-library-heading">Project WAV Deck</h3>
            </div>
            <span className="audio-card-meta">
              {filteredTracks.length} of {mergedTracks.length} tracks
            </span>
          </div>

          <div className="audio-library-toolbar">
            <div className="audio-filter-pills" role="group" aria-label="Filter sound library">
              {FILTER_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`audio-pill${categoryFilter === opt.value ? " active" : ""}`}
                  aria-pressed={categoryFilter === opt.value}
                  onClick={() => setCategoryFilter(opt.value)}
                >
                  <span>{opt.label}</span>
                  <span className="audio-pill-count">{categoryCounts[opt.value]}</span>
                </button>
              ))}
            </div>

            <div className="audio-search-box">
              <Icon name="search" size={14} />
              <input
                type="search"
                aria-label="Search sounds"
                placeholder="Search WAV files or labels…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
          </div>

          {mergedTracks.length === 0 ? (
            <div className="audio-empty-deck">
              <p>No WAV sounds imported yet.</p>
              <button
                type="button"
                className="primary"
                disabled={importing}
                onClick={() => void handleImportSound()}
              >
                <Icon name="upload" size={15} />
                Import WAV
              </button>
            </div>
          ) : filteredTracks.length === 0 ? (
            <p className="audio-empty">No sounds match the current filter or search.</p>
          ) : (
            <div className="audio-track-grid">
              {filteredTracks.map((track) => {
                const previewKey = `track:${track.file}`;
                const isPlaying = playingId === previewKey;
                const usages = usageByFile.get(track.file) ?? [];
                return (
                  <article
                    key={track.file}
                    className={`audio-track-card${isPlaying ? " is-playing" : ""}`}
                  >
                    <div className="audio-track-top">
                      <button
                        type="button"
                        className={`audio-play-btn${isPlaying ? " is-playing" : ""}`}
                        aria-label={
                          isPlaying
                            ? `Stop ${track.label || fileBasename(track.file)}`
                            : `Play ${track.label || fileBasename(track.file)}`
                        }
                        onClick={() => togglePreview(previewKey, track.file)}
                      >
                        <Icon name={isPlaying ? "stop" : "play"} size={14} />
                        <span>{isPlaying ? "Stop" : "Play"}</span>
                      </button>

                      <div className="audio-track-titles">
                        <input
                          type="text"
                          className="audio-track-label-input"
                          aria-label={`Label for ${fileBasename(track.file)}`}
                          value={track.label ?? ""}
                          placeholder={defaultLabelFromFile(track.file)}
                          onChange={(e) => upsertTrack(track.file, { label: e.target.value })}
                        />
                        <code className="audio-track-file" title={track.file}>
                          {track.file}
                        </code>
                      </div>
                    </div>

                    <div className="audio-track-controls">
                      <label className="audio-track-field">
                        <span>Category</span>
                        <select
                          aria-label={`Category for ${fileBasename(track.file)}`}
                          value={track.category}
                          onChange={(e) =>
                            upsertTrack(track.file, {
                              category: e.target.value as AudioTrackCategory,
                            })
                          }
                        >
                          {CATEGORY_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="audio-track-field audio-track-volume">
                        <span className="audio-track-vol-head">
                          <span>Volume</span>
                          <output className="audio-percent">
                            {Math.round(clamp01(track.volume) * 100)}%
                          </output>
                        </span>
                        <input
                          type="range"
                          aria-label={`Volume for ${fileBasename(track.file)}`}
                          min={0}
                          max={100}
                          step={1}
                          value={Math.round(clamp01(track.volume) * 100)}
                          onChange={(e) =>
                            upsertTrack(track.file, {
                              volume: clamp01(Number(e.target.value) / 100),
                            })
                          }
                        />
                      </label>

                      <label className="audio-loop-toggle">
                        <input
                          type="checkbox"
                          aria-label={`Loop ${fileBasename(track.file)}`}
                          checked={track.loop}
                          onChange={(e) => upsertTrack(track.file, { loop: e.target.checked })}
                        />
                        <span>Loop</span>
                      </label>
                    </div>

                    <div className="audio-track-usage">
                      <span className="audio-usage-label">Where used</span>
                      {usages.length === 0 ? (
                        <span className="audio-usage-pill unused">Unused</span>
                      ) : (
                        <div className="audio-usage-pills">
                          {usages.map((u, idx) => (
                            <span
                              key={`${u.kind}-${u.label}-${idx}`}
                              className={`audio-usage-pill ${u.kind}`}
                            >
                              {u.label}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
