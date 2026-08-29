import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { resolveXVideo } from "./x-video.server";

export const resolveXVideoFn = createServerFn({ method: "POST" })
  .validator(
    z.object({
      url: z.string().trim().min(1, "请粘贴链接").max(500),
    }),
  )
  .handler(async ({ data }) => {
    return resolveXVideo(data.url);
  });
