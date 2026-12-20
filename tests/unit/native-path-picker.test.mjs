import assert from "node:assert/strict";
import childProcess from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pickNativePath } from "../../scripts/native-path-picker.mjs";

function fixtures(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "fit-picker-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "Tài liệu #1.pdf");
  fs.writeFileSync(file, "");
  return { directory, file };
}

function useLinuxDisplay(t, display) {
  t.mock.method(os, "platform", () => "linux");
  const values = { DISPLAY: process.env.DISPLAY, WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY };
  t.after(() => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  delete process.env.WAYLAND_DISPLAY;
  if (display) process.env.DISPLAY = ":test";
  else delete process.env.DISPLAY;
}

test("macOS picker selects files and directories and reports cancellation", async (t) => {
  t.mock.method(os, "platform", () => "darwin");
  const { directory, file } = fixtures(t);
  const output = [file, directory, ""];
  const processMock = t.mock.method(childProcess, "execFile", (_command, _args, _options, done) =>
    done(null, `${output.shift()}\n`, "")
  );

  assert.deepEqual(await pickNativePath("file"), { status: "selected", path: file });
  assert.deepEqual(await pickNativePath("directory"), { status: "selected", path: directory });
  assert.deepEqual(await pickNativePath("directory"), { status: "cancelled" });
  const calls = processMock.mock.calls;
  assert.equal(calls[0].arguments[0], "/usr/bin/osascript");
  assert.match(calls[0].arguments[1].join(" "), /choose file/);
  assert.match(calls[1].arguments[1].join(" "), /choose folder/);
  assert.match(calls[2].arguments[1].join(" "), /-128/);
});

test("Windows picker uses Windows Forms and returns the selected UTF-8 path", async (t) => {
  t.mock.method(os, "platform", () => "win32");
  const { directory, file } = fixtures(t);
  const output = [file, directory, ""];
  const processMock = t.mock.method(childProcess, "execFile", (_command, _args, _options, done) =>
    done(null, `${output.shift()}\r\n`, "")
  );

  assert.deepEqual(await pickNativePath("file"), { status: "selected", path: file });
  assert.deepEqual(await pickNativePath("directory"), { status: "selected", path: directory });
  assert.deepEqual(await pickNativePath("directory"), { status: "cancelled" });
  const calls = processMock.mock.calls;
  assert.match(calls[0].arguments[0], /\\powershell\.exe$/i);
  assert.ok(calls[0].arguments[1].includes("-STA"));
  const script = (index) => Buffer.from(calls[index].arguments[1].at(-1), "base64").toString("utf16le");
  assert.match(script(0), /System\.Windows\.Forms\.OpenFileDialog/);
  assert.match(script(1), /System\.Windows\.Forms\.FolderBrowserDialog/);
});

test("Linux falls back to kdialog when zenity is missing or cannot open a display", async (t) => {
  useLinuxDisplay(t, true);
  const { directory, file } = fixtures(t);
  const processMock = t.mock.method(childProcess, "execFile", (command, args, _options, done) => {
    if (command === "zenity") {
      if (args.includes("--directory")) return done({ code: "ENOENT" }, "", "");
      return done({ code: 1 }, "", "Gtk-WARNING: cannot open display");
    }
    done(null, (args.includes("--getexistingdirectory") ? directory : file) + "\n", "");
  });

  assert.deepEqual(await pickNativePath("directory"), { status: "selected", path: directory });
  assert.deepEqual(await pickNativePath("file"), { status: "selected", path: file });
  assert.deepEqual(processMock.mock.calls.map(call => call.arguments[0]), ["zenity", "kdialog", "zenity", "kdialog"]);
  assert.ok(processMock.mock.calls[3].arguments[1].includes("--getopenfilename"));
});

test("Linux cancellation does not launch a second dialog", async (t) => {
  useLinuxDisplay(t, true);
  const processMock = t.mock.method(childProcess, "execFile", (_command, _args, _options, done) =>
    done({ code: 1 }, "", "Gtk-Message: Failed to load module")
  );

  assert.deepEqual(await pickNativePath("file"), { status: "cancelled" });
  assert.equal(processMock.mock.callCount(), 1);
});

test("a headless Linux session does not launch a picker", async (t) => {
  useLinuxDisplay(t, false);
  const processMock = t.mock.method(childProcess, "execFile", () => assert.fail("unexpected dialog process"));

  assert.deepEqual(await pickNativePath("directory"), { status: "unavailable" });
  assert.equal(processMock.mock.callCount(), 0);
});

test("picker rejects relative, missing and wrong-type paths", async (t) => {
  t.mock.method(os, "platform", () => "darwin");
  const { directory, file } = fixtures(t);
  const output = ["relative.pdf", path.join(directory, "missing"), file, directory];
  t.mock.method(childProcess, "execFile", (_command, _args, _options, done) => done(null, output.shift() + "\n", ""));

  assert.deepEqual(await pickNativePath("file"), { status: "invalid" });
  assert.deepEqual(await pickNativePath("file"), { status: "invalid" });
  assert.deepEqual(await pickNativePath("directory"), { status: "invalid" });
  assert.deepEqual(await pickNativePath("file"), { status: "invalid" });
});
