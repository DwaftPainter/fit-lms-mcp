import childProcess from "node:child_process";
import { stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const DISPLAY_ERROR = /cannot open display|could not connect to display|unable to init server|failed to connect to wayland|could not (?:find|load) the qt platform plugin/i;

function executePicker(command, args, cancelOnOne = false) {
  return new Promise(resolve => {
    childProcess.execFile(command, args, { encoding: "utf8", windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        const cancelled = cancelOnOne && error.code === 1 && !DISPLAY_ERROR.test(stderr);
        resolve({ status: cancelled ? "cancelled" : "unavailable" });
        return;
      }
      // Remove the dialog command's newline while preserving spaces in the path.
      const selected = stdout.replace(/\r?\n$/, "");
      resolve(selected ? { status: "selected", path: selected } : { status: "cancelled" });
    });
  });
}

function pickOnMac(directory) {
  const action = directory ? "choose folder" : "choose file";
  const script = `try
  return POSIX path of (${action})
on error number -128
  return ""
end try`;
  return executePicker("/usr/bin/osascript", ["-e", script]);
}

function pickOnWindows(directory) {
  const executable = path.win32.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const dialogType = directory ? "FolderBrowserDialog" : "OpenFileDialog";
  const pathProperty = directory ? "SelectedPath" : "FileName";
  const script = `
$ErrorActionPreference = 'Stop'
if (-not [Environment]::UserInteractive) { exit 1 }
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Windows.Forms
$dialog = New-Object System.Windows.Forms.${dialogType}
try {
  if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    [Console]::WriteLine($dialog.${pathProperty})
  }
} finally {
  $dialog.Dispose()
}`;
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  return executePicker(executable, ["-NoLogo", "-NoProfile", "-NonInteractive", "-STA", "-EncodedCommand", encoded]);
}

async function openPicker(directory) {
  switch (os.platform()) {
    case "darwin":
      return pickOnMac(directory);
    case "win32":
      return pickOnWindows(directory);
    case "linux": {
      if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) break;
      const zenityArgs = directory ? ["--file-selection", "--directory"] : ["--file-selection"];
      const selection = await executePicker("zenity", zenityArgs, true);
      if (selection.status !== "unavailable") return selection;
      return executePicker("kdialog", [directory ? "--getexistingdirectory" : "--getopenfilename", "."], true);
    }
  }
  return { status: "unavailable" };
}

/**
 * Browse for an existing file or directory on the local desktop.
 * Returns a status of selected, cancelled, unavailable, or invalid.
 */
export async function pickNativePath(kind) {
  if (kind !== "file" && kind !== "directory") throw new TypeError("Picker kind must be file or directory");
  const directory = kind === "directory";
  const selection = await openPicker(directory);
  if (selection.status !== "selected") return selection;

  if (path.isAbsolute(selection.path)) {
    try {
      const file = await stat(selection.path);
      if (directory ? file.isDirectory() : file.isFile()) return selection;
    } catch {
      // The path may have moved or become inaccessible while the dialog was open.
    }
  }
  return { status: "invalid" };
}
