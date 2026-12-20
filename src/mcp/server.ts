import { MCPServer, MCPServerConfig } from "mcp-framework";
import GetMyCoursesTool from "./tools/get-my-courses.js";
import DeadlinesTool from "../tools/DeadlinesTool.js";
import AssignmentsTool from "../tools/AssignmentsTool.js";
import GetCourseAssignmentsTool from "../tools/GetCourseAssignmentsTool.js";
import GetUpcomingDeadlinesTool from "../tools/GetUpcomingDeadlinesTool.js";
import GetCourseContentsTool from "../tools/GetCourseContentsTool.js";
import GetAssignmentDetailTool from "../tools/GetAssignmentDetailTool.js";
import GetCourseAnnouncementsTool from "../tools/GetCourseAnnouncementsTool.js";
import GetMaterialDetailTool from "../tools/GetMaterialDetailTool.js";
import GetSiteAnnouncementsTool from "../tools/GetSiteAnnouncementsTool.js";
import DownloadAnnouncementAttachmentTool from "../tools/DownloadAnnouncementAttachmentTool.js";

export function createServer(config?: MCPServerConfig): MCPServer {
  const server = new MCPServer({
    name: "hanu-lms-mcp",
    version: "0.0.1",
    ...config,
  });

  server.addTool(GetMyCoursesTool);
  server.addTool(DeadlinesTool);
  server.addTool(AssignmentsTool);
  server.addTool(GetCourseAssignmentsTool);
  server.addTool(GetUpcomingDeadlinesTool);
  server.addTool(GetCourseContentsTool);
  server.addTool(GetAssignmentDetailTool);
  server.addTool(GetCourseAnnouncementsTool);
  server.addTool(GetMaterialDetailTool);
  server.addTool(GetSiteAnnouncementsTool);
  server.addTool(DownloadAnnouncementAttachmentTool);

  return server;
}

export default createServer;
