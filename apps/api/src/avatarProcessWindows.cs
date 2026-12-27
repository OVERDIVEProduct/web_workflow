using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;

// The decoder receives stdin only after assignment to a kill-on-close Job Object.
public static class AvatarProcessWindows {
  [StructLayout(LayoutKind.Sequential)] struct Basic {
    public long ProcessTime, JobTime;
    public uint Flags;
    public UIntPtr MinWorkingSet, MaxWorkingSet;
    public uint ActiveProcesses;
    public UIntPtr Affinity;
    public uint Priority, Scheduling;
  }
  [StructLayout(LayoutKind.Sequential)] struct IO {
    public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
  }
  [StructLayout(LayoutKind.Sequential)] struct Extended {
    public Basic Basic;
    public IO IO;
    public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
  }
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
  [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int type, IntPtr info, uint length);
  [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
  [DllImport("kernel32.dll")] static extern bool TerminateJobObject(IntPtr job, uint exitCode);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  public static int Run(string node, string worker, ulong memoryBytes, uint cpuSeconds) {
    IntPtr job = CreateJobObject(IntPtr.Zero, null);
    if (job == IntPtr.Zero) return 74;
    Process child = null;
    try {
      var limits = new Extended();
      limits.Basic.Flags = 0x2000 | 0x100 | 0x2 | 0x8; // kill-on-close, memory, CPU time, process count
      limits.Basic.ProcessTime = (long)cpuSeconds * 10000000L;
      limits.Basic.ActiveProcesses = 1;
      limits.ProcessMemory = new UIntPtr(memoryBytes);
      int size = Marshal.SizeOf(typeof(Extended));
      IntPtr info = Marshal.AllocHGlobal(size);
      try {
        Marshal.StructureToPtr(limits, info, false);
        if (!SetInformationJobObject(job, 9, info, (uint)size)) return 74;
      } finally { Marshal.FreeHGlobal(info); }
      var start = new ProcessStartInfo(node, "--max-old-space-size=32 \"" + worker + "\"");
      start.UseShellExecute = false; start.CreateNoWindow = true;
      start.RedirectStandardInput = true; start.RedirectStandardOutput = true; start.RedirectStandardError = true;
      child = Process.Start(start);
      if (!AssignProcessToJobObject(job, child.Handle)) { child.Kill(); child.WaitForExit(); return 74; }
      Process process = child;
      Task input = Task.Run(() => { try { Console.OpenStandardInput().CopyTo(process.StandardInput.BaseStream); process.StandardInput.Close(); } catch (IOException) {} });
      Task output = Task.Run(() => process.StandardOutput.BaseStream.CopyTo(Console.OpenStandardOutput()));
      Task errors = Task.Run(() => process.StandardError.BaseStream.CopyTo(Stream.Null));
      // Job CPU-time notification/enforcement differs under nested host jobs.
      // Independently enforce total user+kernel CPU from outside the decoder job.
      while (!process.WaitForExit(50)) {
        try {
          if (process.TotalProcessorTime.TotalSeconds >= cpuSeconds) {
            if (!TerminateJobObject(job, 76)) { process.Kill(); }
            process.WaitForExit(); break;
          }
        } catch (InvalidOperationException) { if (!process.HasExited) throw; }
      }
      output.Wait(); errors.Wait();
      return process.ExitCode;
    } finally { CloseHandle(job); if (child != null) child.Dispose(); }
  }
}
