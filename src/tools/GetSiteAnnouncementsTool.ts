import { MCPTool } from "mcp-framework";
import { z } from "zod";
import { loadConfig } from "../config/env.js";
import { getAuthProvider } from "../moodle/auth/provider-factory.js";
import { MoodleClient } from "../moodle/client.js";
import { SiteAnnouncementService } from "../services/site-announcement.service.js";

class GetSiteAnnouncementsTool extends MCPTool<{ page?: number }> {
  name = "get_site_announcements";
  description = "Read up to 10 posts from the site-wide FIT Announcements forum, including text and downloadable attachments.";
  annotations = { readOnlyHint: true, destructiveHint: false };
  schema = z.object({
    page: z.number().int().nonnegative().safe().optional().describe("Zero-based page number. Defaults to 0."),
  });

  async execute(input: { page?: number }) {
    const config = loadConfig();
    const client = new MoodleClient({ ...config, authProvider: getAuthProvider(config) });
    return new SiteAnnouncementService(client).getAnnouncements(input.page);
  }
}

export default GetSiteAnnouncementsTool;
