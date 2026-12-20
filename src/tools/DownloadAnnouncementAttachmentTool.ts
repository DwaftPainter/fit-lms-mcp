import { MCPTool } from "mcp-framework";
import { z } from "zod";
import { loadConfig } from "../config/env.js";
import { getAuthProvider } from "../moodle/auth/provider-factory.js";
import { MoodleClient } from "../moodle/client.js";
import { SiteAnnouncementService } from "../services/site-announcement.service.js";

interface DownloadAnnouncementAttachmentInput {
  discussionId: number;
  fileUrl?: string;
}

class DownloadAnnouncementAttachmentTool extends MCPTool<DownloadAnnouncementAttachmentInput> {
  name = "download_announcement_attachment";
  description = "Download one attachment from a site-wide FIT announcement to the local MCP server. Returns its saved path, filename, and size.";
  annotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false };
  schema = z.object({
    discussionId: z.number().int().positive().safe().describe("Announcement ID from get_site_announcements"),
    fileUrl: z.string().url().optional().describe("Exact attachment URL from get_site_announcements. Required if there is more than one file."),
  });

  async execute(input: DownloadAnnouncementAttachmentInput) {
    const config = loadConfig();
    const client = new MoodleClient({ ...config, authProvider: getAuthProvider(config) });
    return new SiteAnnouncementService(client).downloadAttachment(input.discussionId, input.fileUrl, config.downloadDir);
  }
}

export default DownloadAnnouncementAttachmentTool;
