import { Check, Copy, Film, Image as ImageIcon, RefreshCw, Sparkles, Upload, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Video } from '../../../shared/src/index.ts';
import { serverApi } from '../lib/api.ts';

interface PlanDetailModalProps {
  video: Video | null;
  channelName?: string;
  onClose: () => void;
  onRegenerate?: (video: Video) => void;
  regenerating?: boolean;
  onVideoUpdated?: (video: Video) => void;
}

function AuthorizedSceneImage({
  videoId,
  sceneIndex,
  refreshKey,
}: {
  videoId: string;
  sceneIndex: number;
  refreshKey: number;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    setMissing(false);
    serverApi
      .fetchSceneImageUrl(videoId, sceneIndex)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setSrc(url);
      })
      .catch(() => {
        if (active) setMissing(true);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [videoId, sceneIndex, refreshKey]);

  if (missing || !src) {
    return (
      <div className="h-32 w-full rounded-lg border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 flex items-center justify-center text-[11px] text-slate-500 dark:text-slate-400 gap-1.5">
        <ImageIcon className="w-4 h-4" />
        <span>{missing ? 'Image not generated yet' : 'Loading preview...'}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={`Scene ${sceneIndex}`}
      className="h-36 w-full object-cover rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-900"
    />
  );
}

function AuthorizedThumbnail({ videoId, refreshKey }: { videoId: string; refreshKey: number }) {
  const [src, setSrc] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    serverApi
      .fetchThumbnailUrl(videoId)
      .then((url) => {
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setSrc(url);
      })
      .catch(() => {
        // ignore if not rendered yet
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [videoId, refreshKey]);

  if (!src) return null;
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
      <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/60 text-xs font-semibold text-slate-900 dark:text-white uppercase tracking-wider">
        YouTube Thumbnail (1280x720 JPG)
      </div>
      <div className="p-4">
        <img
          src={src}
          alt="Generated video thumbnail"
          className="w-full max-w-md rounded-lg border border-slate-200 dark:border-slate-700"
        />
      </div>
    </div>
  );
}

export function PlanDetailModal({
  video,
  channelName,
  onClose,
  onRegenerate,
  regenerating,
  onVideoUpdated,
}: PlanDetailModalProps) {
  const [copiedScript, setCopiedScript] = useState(false);
  const [copiedDescription, setCopiedDescription] = useState(false);
  const [busyScene, setBusyScene] = useState<number | null>(null);
  const [sceneError, setSceneError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  if (!video) return null;

  const scenes = video.scenes ?? [];
  const wordCount = video.fullScript ? video.fullScript.trim().split(/\s+/).length : 0;

  const handleCopyScript = async () => {
    if (!video.fullScript) return;
    await navigator.clipboard.writeText(video.fullScript);
    setCopiedScript(true);
    setTimeout(() => setCopiedScript(false), 2000);
  };

  const handleCopyDescription = async () => {
    if (!video.description) return;
    await navigator.clipboard.writeText(video.description);
    setCopiedDescription(true);
    setTimeout(() => setCopiedDescription(false), 2000);
  };

  const handleRegenerateScene = async (sceneIndex: number) => {
    setBusyScene(sceneIndex);
    setSceneError(null);
    try {
      const updated = await serverApi.regenerateSceneImage(video.id, sceneIndex);
      setRefreshKey((k) => k + 1);
      onVideoUpdated?.(updated);
    } catch (err) {
      setSceneError(err instanceof Error ? err.message : 'Failed regenerating scene image.');
    } finally {
      setBusyScene(null);
    }
  };

  const handleUploadScene = async (sceneIndex: number, file: File) => {
    setBusyScene(sceneIndex);
    setSceneError(null);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed reading image file.'));
        reader.readAsDataURL(file);
      });
      const updated = await serverApi.uploadSceneImage(video.id, sceneIndex, base64);
      setRefreshKey((k) => k + 1);
      onVideoUpdated?.(updated);
    } catch (err) {
      setSceneError(err instanceof Error ? err.message : 'Failed uploading replacement image.');
    } finally {
      setBusyScene(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="plan-detail-title"
    >
      <div className="w-full max-w-4xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl overflow-hidden my-8 max-h-[90vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 bg-white dark:bg-slate-900 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              <span className="font-medium text-slate-700 dark:text-slate-200">{channelName || 'Content Profile'}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{video.targetLengthSeconds}s target</span>
              {video.actualTotalSeconds ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                    {video.actualTotalSeconds}s actual audio
                  </span>
                </>
              ) : video.estimatedTotalSeconds ? (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{video.estimatedTotalSeconds}s planned</span>
                </>
              ) : null}
              {video.providerUsed && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-xs text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 px-2 py-0.5 rounded">
                    {video.providerUsed}
                    {video.modelUsed ? ` (${video.modelUsed})` : ''}
                  </span>
                </>
              )}
            </div>
            <h2 id="plan-detail-title" className="text-lg font-semibold text-slate-900 dark:text-white truncate mt-1">
              {video.title || video.topic}
            </h2>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onRegenerate && (
              <button
                type="button"
                onClick={() => onRegenerate(video)}
                disabled={regenerating}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <Sparkles className={`w-3.5 h-3.5 ${regenerating ? 'animate-spin' : ''}`} />
                <span>{regenerating ? 'Regenerating...' : 'Re-plan with AI'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="p-6 overflow-y-auto space-y-6 flex-1">
          {sceneError && (
            <div className="p-3 text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 rounded-lg">
              {sceneError}
            </div>
          )}

          {/* Topic & Metadata overview */}
          <div className="bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700 rounded-xl p-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <div>
              <div className="text-slate-500 dark:text-slate-400 font-medium">Topic</div>
              <div className="text-slate-900 dark:text-white mt-0.5 font-medium">{video.topic}</div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400 font-medium">Script Metric</div>
              <div className="text-slate-900 dark:text-white mt-0.5 font-mono tabular-nums">
                {wordCount} words · ~
                {Math.round(
                  (wordCount /
                    (video.actualTotalSeconds ||
                      video.estimatedTotalSeconds ||
                      video.targetLengthSeconds ||
                      60)) *
                    60
                )}{' '}
                WPM
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400 font-medium">Scene Breakdown</div>
              <div className="text-slate-900 dark:text-white mt-0.5 font-mono tabular-nums">
                {scenes.length} visual scenes
              </div>
            </div>
          </div>

          {video.thumbnailPath && <AuthorizedThumbnail videoId={video.id} refreshKey={refreshKey} />}

          {/* Full Narration Script */}
          {video.fullScript && (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-800/50">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white uppercase tracking-wider">
                  Full Narration Script
                </h3>
                <button
                  type="button"
                  onClick={handleCopyScript}
                  className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-medium"
                >
                  {copiedScript ? <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedScript ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <div className="p-5 text-sm text-slate-700 dark:text-slate-200 leading-relaxed font-sans whitespace-pre-wrap">
                {video.fullScript}
              </div>
            </section>
          )}

          {/* Scene by Scene breakdown + Image Previews */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Scenes &amp; Visual Assets ({scenes.length})
              </h3>
            </div>

            {scenes.length === 0 ? (
              <div className="p-8 text-center bg-slate-50 dark:bg-slate-800/50 rounded-xl border border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">
                No scenes generated yet. Click &quot;Re-plan with AI&quot; to generate scene breakdown.
              </div>
            ) : (
              <div className="space-y-3">
                {scenes.map((scene) => (
                  <div
                    key={scene.sceneIndex}
                    className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="w-6 h-6 rounded-full bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-mono font-semibold flex items-center justify-center shrink-0">
                          {scene.sceneIndex}
                        </span>
                        <span className="text-xs font-mono font-medium text-slate-600 dark:text-slate-300 tabular-nums">
                          {scene.actualSeconds
                            ? `${scene.actualSeconds.toFixed(2)}s actual`
                            : `${scene.estimatedDurationSeconds}s est`}
                        </span>
                        {scene.sceneType && (
                          <span className="text-[11px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 px-1.5 py-0.5 rounded">
                            {scene.sceneType}
                          </span>
                        )}
                        {scene.fallbackUsed && (
                          <span className="text-[11px] font-mono bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 px-1.5 py-0.5 rounded border border-amber-200 dark:border-amber-800">
                            gradient fallback
                          </span>
                        )}
                        {scene.imageProviderUsed && !scene.fallbackUsed && (
                          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                            {scene.imageProviderUsed}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={busyScene === scene.sceneIndex}
                          onClick={() => void handleRegenerateScene(scene.sceneIndex)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-md transition-colors disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3 h-3 ${busyScene === scene.sceneIndex ? 'animate-spin' : ''}`}
                          />
                          <span>Regenerate image</span>
                        </button>

                        <label className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md cursor-pointer transition-colors">
                          <Upload className="w-3 h-3" />
                          <span>Upload</span>
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) {
                                void handleUploadScene(scene.sceneIndex, file);
                              }
                              e.target.value = '';
                            }}
                          />
                        </label>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
                      <div>
                        <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">
                          Preview
                        </div>
                        {scene.imagePath ? (
                          <AuthorizedSceneImage
                            videoId={video.id}
                            sceneIndex={scene.sceneIndex}
                            refreshKey={refreshKey}
                          />
                        ) : (
                          <div className="h-32 w-full rounded-lg border border-dashed border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50 flex items-center justify-center text-[11px] text-slate-500 dark:text-slate-400">
                            Not generated yet
                          </div>
                        )}
                      </div>

                      <div>
                        <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">
                          Voiceover Narration
                        </div>
                        <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed bg-slate-50/70 dark:bg-slate-800/50 p-3 rounded-lg border border-slate-100 dark:border-slate-700">
                          &ldquo;{scene.narration}&rdquo;
                        </p>
                      </div>

                      <div>
                        <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">
                          Visual Prompt
                        </div>
                        <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed bg-slate-50/70 dark:bg-slate-800/50 p-3 rounded-lg border border-slate-100 dark:border-slate-700 font-mono">
                          {scene.imagePromptUsed || scene.visualPrompt}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Caption Timing Preview */}
          {video.captions && (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-800/50">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white uppercase tracking-wider">
                  Caption Timing Preview ({video.captions.alignmentMode})
                </h3>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  {video.captions.cues.length} cues · {video.captions.words.length} words
                </span>
              </div>
              <pre className="p-4 text-xs font-mono text-slate-700 dark:text-slate-300 bg-slate-50/40 dark:bg-slate-950/60 max-h-56 overflow-y-auto whitespace-pre-wrap">
                {video.captions.previewText}
              </pre>
            </section>
          )}

          {/* YouTube Description */}
          {video.description && (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-800/50">
                <h3 className="text-xs font-semibold text-slate-900 dark:text-white uppercase tracking-wider">
                  YouTube Description &amp; Hashtags
                </h3>
                <button
                  type="button"
                  onClick={handleCopyDescription}
                  className="inline-flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-medium"
                >
                  {copiedDescription ? <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedDescription ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <div className="p-5 text-xs text-slate-700 dark:text-slate-300 font-mono whitespace-pre-wrap leading-relaxed">
                {video.description}
              </div>
            </section>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/90 flex items-center justify-between shrink-0">
          <div className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
            <Film className="w-3.5 h-3.5 text-slate-400" />
            <span>
              Status: {video.status}
              {video.progress ? ` · ${video.progress.stage} (${video.progress.percent}%)` : ''}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
