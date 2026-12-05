import { createFileRoute } from "@tanstack/react-router";
import { VideoDownloader } from "@/components/video-downloader";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return (
    <div className="min-h-dvh overflow-x-clip bg-background text-foreground">
      <VideoDownloader />
    </div>
  );
}
