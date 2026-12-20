import { z } from "zod";
import type { AnnouncementPost } from "./course-announcements.js";

interface AnnouncementAttachment {
  name: string;
  url: string;
  sizeBytes?: number;
}

const attachmentSchema = z.object({
  filename: z.string().min(1),
  url: z.string().min(1),
  isdir: z.boolean().optional(),
  filesize: z.number().int().nonnegative().safe().optional(),
});

function validFilePath(path: string, encoded: boolean): boolean {
  try {
    return path.slice(1).split("/").every(part => {
      const segment = encoded ? decodeURIComponent(part) : part;
      return segment !== "." && segment !== ".." && !/[/\\\p{Cc}]/u.test(segment);
    });
  } catch {
    return false;
  }
}

export function announcementAttachments(post: AnnouncementPost, baseUrl: string): AnnouncementAttachment[] {
  if (post.id === undefined) return [];
  const endpoint = new URL(`${baseUrl}/pluginfile.php`);
  const filePath = new RegExp(`^/[1-9]\\d*/mod_forum/(?:attachment|post)/${post.id}/(?:[^/]+/)*[^/]+$`);
  const attachments = new Map<string, AnnouncementAttachment>();

  for (const files of [post.attachments, post.messageinlinefiles]) {
    if (!Array.isArray(files)) continue;
    for (const file of files) {
      const result = attachmentSchema.safeParse(file);
      if (!result.success || result.data.isdir || !URL.canParse(result.data.url, endpoint)) continue;
      const source = new URL(result.data.url, endpoint);
      if (source.origin !== endpoint.origin || source.username || source.password) continue;
      const queryPath = source.pathname === endpoint.pathname;
      const filesInQuery = source.searchParams.getAll("file");
      if (filesInQuery.length !== (queryPath ? 1 : 0)) continue;
      const path = queryPath ? filesInQuery[0] :
        source.pathname.startsWith(`${endpoint.pathname}/`) ? source.pathname.slice(endpoint.pathname.length) : null;
      if (!path || !filePath.test(path) || !validFilePath(path, !queryPath)) continue;

      const forceDownload = source.searchParams.get("forcedownload") === "1";
      source.search = "";
      source.hash = "";
      if (queryPath) source.searchParams.set("file", path);
      if (forceDownload) source.searchParams.set("forcedownload", "1");
      if (!attachments.has(path)) {
        attachments.set(path, { name: result.data.filename, url: source.toString(), sizeBytes: result.data.filesize });
      }
    }
  }
  return [...attachments.values()];
}
