import assert from "node:assert/strict";
import test from "node:test";
import { announcementAttachments } from "../../dist/moodle/api/announcement-attachments.js";

const base = "https://example.invalid/lms";
const endpoint = `${base}/pluginfile.php`;
const prefix = "/24/mod_forum/attachment/102/";
const query = name => `${endpoint}?${new URLSearchParams({ file: prefix + name })}`;

test("ambiguous or malformed pluginfile paths do not hide valid files", () => {
  const urls = [
    query("../other.pdf"), query("sub/./other.pdf"), query("a\\b"), query("a\0b"),
    `${query("a")}&file=other`, `${endpoint + prefix}a?file=other`,
    ...["%2Fother", "%5C", "%00", "%zz", "folder/Exam%20guide.pdf"].map(name => endpoint + prefix + name),
    query("folder/Tài liệu.pdf"),
  ];
  const attachments = urls.map(url => ({ filename: "document.pdf", url }));
  const files = announcementAttachments({ id: 102, attachments }, base);
  assert.deepEqual(files.map(file => file.url), urls.slice(-2));
});
