import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { announcementAttachments } from "../moodle/api/announcement-attachments.js";
import { fetchAnnouncementPosts, formatAnnouncement, parseAnnouncementsForum } from "../moodle/api/course-announcements.js";
import { MoodleClient } from "../moodle/client.js";
import { MoodleError } from "../moodle/errors.js";

// The FIT LMS front-page news forum has its own course, module, and forum IDs.
const SITE_FORUM = { courseId: 1, courseModuleId: 1, forumId: 1 };

function localFileName(name: string): string {
  const sanitized = name.replace(/[<>:"/\\|?*\p{Cc}]/gu, "_").replace(/[. ]+$/, "");
  const reserved = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(sanitized);
  const safe = reserved ? `_${sanitized}` : sanitized;
  return safe && Buffer.byteLength(safe) <= 255 ? safe : "attachment";
}

export class SiteAnnouncementService {
  constructor(private readonly client: MoodleClient) {}

  async getAnnouncements(page = 0) {
    const { baseUrl } = this.client;
    const html = await this.client.getForumPage(SITE_FORUM.courseModuleId, page);
    const discussions = parseAnnouncementsForum(html, baseUrl);
    if (!discussions || discussions.some(discussion => discussion.forumId !== SITE_FORUM.forumId)) {
      throw new MoodleError("Unrecognized FIT site Announcements forum", "MOODLE_RESPONSE_ERROR");
    }
    const posts = await fetchAnnouncementPosts(this.client, SITE_FORUM.courseId, discussions, true);
    return posts.map(post => ({
      ...formatAnnouncement(post, baseUrl),
      attachments: announcementAttachments(post, baseUrl),
    }));
  }

  async downloadAttachment(discussionId: number, fileUrl?: string, downloadDir?: string) {
    const [post] = await fetchAnnouncementPosts(this.client, SITE_FORUM.courseId, [{ id: discussionId, forumId: SITE_FORUM.forumId }], true);
    if (!post) throw new MoodleError("Site announcement is unavailable", "ANNOUNCEMENT_NOT_AVAILABLE");
    const attachments = announcementAttachments(post, this.client.baseUrl);
    if (!fileUrl && attachments.length > 1) {
      throw new MoodleError("This announcement has multiple files. Pass the file URL from get_site_announcements", "ATTACHMENT_SELECTION_REQUIRED");
    }
    const attachment = fileUrl ? attachments.find(file => file.url === fileUrl) : attachments[0];
    if (!attachment) throw new MoodleError("Requested file is unavailable on this site announcement", "ATTACHMENT_NOT_AVAILABLE");

    const root = resolve(downloadDir ?? join(homedir(), "Downloads", "fit-lms"));
    const fileName = localFileName(attachment.name);
    let directory: string | undefined;
    try {
      await mkdir(root, { recursive: true, mode: 0o700 });
      directory = await mkdtemp(join(root, `announcement-${discussionId}-`));
      const path = join(directory, fileName);
      const sizeBytes = await this.client.downloadAttachment(attachment.url, path);
      if (attachment.sizeBytes !== undefined && sizeBytes !== attachment.sizeBytes) {
        throw new MoodleError("Downloaded file size differs from the announcement. Refresh the announcement and retry", "ATTACHMENT_SIZE_MISMATCH");
      }
      return { discussionId, fileName, path, sizeBytes };
    } catch (error) {
      if (directory) await rm(directory, { recursive: true, force: true });
      if (error instanceof MoodleError) throw error;
      throw new MoodleError("Could not save the announcement attachment locally", "ATTACHMENT_SAVE_ERROR");
    }
  }
}
