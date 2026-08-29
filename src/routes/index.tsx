import { createFileRoute } from "@tanstack/react-router";
import { VideoDownloader } from "@/components/video-downloader";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return (
    <main className="relative min-h-dvh overflow-x-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-72 bg-[radial-gradient(ellipse_at_top,var(--wash),transparent_70%)]"
      />
      <VideoDownloader />
    </main>
  );
}
