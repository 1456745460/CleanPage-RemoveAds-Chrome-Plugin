import type { ContentRuntime } from "./content-runtime";

export function advertEnd(
  label: string,
  start: number,
  end: number,
  time: number,
  duration: number,
) {
  if (
    !/^(?:ad|ads|advertisement|ad break|preroll|midroll|广告|廣告|插播广告)$/i.test(
      label.trim(),
    )
  )
    return;
  if (
    Number.isFinite(end) &&
    start >= 0 &&
    start <= time &&
    time < end &&
    end <= duration &&
    end - start <= 300
  )
    return end;
}

export const adVideo =
  'video:is([data-ad-video]:not([data-ad-video="false"]),[data-video-type="ad"],.ad-video,.video-ad-clip)';
export const videoLayer =
  '.pause-ad,.pause-ads,.preroll-ad,.video-ad-overlay,.player-ad-overlay,[data-player-ad],[data-ad-type="pause"],[data-ad-type="preroll"]';

// 仅处理播放器主动提供的章节或元数据。字幕和普通媒体地址不参与判断。
export function watchVideo(
  video: HTMLVideoElement,
  runtime: ContentRuntime,
  signal: AbortSignal,
  blocked: () => boolean,
) {
  function pauseAd() {
    if (runtime.ctx.isValid && blocked() && !video.paused) video.pause();
  }
  function skipMarkedBreak() {
    if (
      runtime.ctx.isInvalid ||
      video.paused ||
      video.seeking ||
      video.duration <= 0 ||
      blocked()
    )
      return;
    for (const track of Array.from(video.textTracks)) {
      if (track.kind !== "metadata" && track.kind !== "chapters") continue;
      for (const cue of Array.from(track.activeCues ?? [])) {
        if (!(cue instanceof VTTCue)) continue;
        const end = advertEnd(
          cue.text,
          cue.startTime,
          cue.endTime,
          video.currentTime,
          video.duration,
        );
        if (end === undefined) continue;
        for (let i = 0; i < video.seekable.length; i++)
          if (video.seekable.start(i) <= end && end <= video.seekable.end(i)) {
            video.currentTime = end;
            void runtime.send({
              type: "log",
              kind: "element",
              reason: "已跳过广告时间段",
              count: 1,
            });
            return;
          }
      }
    }
  }
  video.addEventListener("play", pauseAd, { signal });
  video.addEventListener("timeupdate", skipMarkedBreak, { signal });
}
