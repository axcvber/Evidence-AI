/** A frame of the demo video (a cited answer): its poster, or the picture when there's no video. */
const POSTER = '/landing/demo-poster.jpg';
const DESCRIPTION =
  'Demo video: asking questions with cited answers, permissions, search, sharing and evals';

/**
 * The demo video, a walkthrough of a user demo with voiceover, served from a public R2 bucket
 * (`LANDING_VIDEO_URL`). Only its first bytes download until it plays (preload="metadata").
 * Without the URL the poster frame stands alone.
 */
export function ProductShot({ videoUrl }: { videoUrl: string | undefined }) {
  return (
    <section className="mx-auto max-w-6xl px-6 pb-20">
      <figure className="overflow-hidden rounded-xl border bg-muted shadow-sm">
        {videoUrl ? (
          <video
            src={videoUrl}
            poster={POSTER}
            controls
            playsInline
            preload="metadata"
            width={1440}
            height={900}
            className="h-auto w-full"
            aria-label={DESCRIPTION}
          />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element -- a fixed-size static frame
          <img src={POSTER} alt={DESCRIPTION} width={1440} height={900} className="h-auto w-full" />
        )}
      </figure>
    </section>
  );
}
