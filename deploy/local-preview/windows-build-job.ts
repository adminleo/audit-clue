/** Isolate one Windows build and its buildx subprocess in an anonymous, kill-on-close Job Object. */
export function inBuildJob(args: string[]) {
  return process.platform === "win32" ? [process.execPath, "--no-env-file", import.meta.path, ...args] : args;
}

if (import.meta.main) {
  const { dlopen, ptr } = await import("bun:ffi");
  const { symbols } = dlopen("kernel32.dll", {
    CreateJobObjectW: { args: ["ptr", "ptr"], returns: "i64" },
    SetInformationJobObject: { args: ["i64", "u32", "ptr", "u32"], returns: "i32" },
    AssignProcessToJobObject: { args: ["i64", "i64"], returns: "i32" },
    GetLastError: { args: [], returns: "u32" },
  });
  // Win64 JOBOBJECT_EXTENDED_LIMIT_INFORMATION, with BasicLimitInformation.LimitFlags at byte 16.
  const limits = new Uint8Array(144);
  new DataView(limits.buffer).setUint32(16, 0x2000, true); // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
  const job = symbols.CreateJobObjectW(null, null);
  if (
    !job ||
    !symbols.SetInformationJobObject(job, 9, ptr(limits), limits.length) || // JobObjectExtendedLimitInformation
    !symbols.AssignProcessToJobObject(job, -1n) // GetCurrentProcess() pseudo-handle
  ) {
    throw new Error("Could not isolate the Windows build process. Win32 error " + symbols.GetLastError());
  }
  // This helper alone owns the handle. Its children inherit job membership before they execute.
  // Exiting, timing out, or aborting the helper closes the handle and ends only this build tree.
  const child = Bun.spawn(process.argv.slice(2), { stdin: "inherit", stdout: "inherit", stderr: "inherit" });
  process.exit(await child.exited);
}
