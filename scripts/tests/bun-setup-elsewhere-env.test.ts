import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";

import { elsewhereEnv } from "../test-bun-setup.ts";

describe("separate Bun setup elsewhere environment", () => {
  it("forwards PSModuleAnalysisCachePath on Windows without leaking runtimes or host profile", function* () {
    const directory = "C:\\Temp\\elsewhere";
    const cacheDir = "C:\\Temp\\elsewhere-cache";
    const hostBase = {
      SystemRoot: "C:\\Windows",
      PATH: "C:\\Program Files\\nodejs;C:\\Users\\runneradmin\\.bun\\bin",
      HOME: "C:\\Users\\runneradmin",
      PSModulePath: "C:\\Program Files\\WindowsPowerShell\\Modules",
      EXTRA_HOST_VAR: "should-not-leak",
    };

    const absent = elsewhereEnv(directory, cacheDir, {
      platform: "win32",
      hostEnv: hostBase,
    });
    expect(absent).toEqual({
      PATH: "C:\\Windows\\System32",
      SystemRoot: "C:\\Windows",
      USERPROFILE: directory,
      LOCALAPPDATA: directory,
      APPDATA: directory,
      TEMP: directory,
      TMP: directory,
      BUN_INSTALL_CACHE_DIR: cacheDir,
      BUN_CONFIG_REGISTRY: "http://127.0.0.1:9/",
    });

    for (const key of [
      "PSModuleAnalysisCachePath",
      "PSMODULEANALYSISCACHEPATH",
      "psmoduleanalysiscachepath",
    ]) {
      const forwarded = elsewhereEnv(directory, cacheDir, {
        platform: "win32",
        hostEnv: {
          ...hostBase,
          [key]: "C:\\PSModuleAnalysisCachePath\\ModuleAnalysisCache",
        },
      });
      expect(forwarded).toEqual({
        ...absent,
        PSModuleAnalysisCachePath: "C:\\PSModuleAnalysisCachePath\\ModuleAnalysisCache",
      });
    }

    expect(
      elsewhereEnv(directory, cacheDir, {
        platform: "win32",
        hostEnv: { ...hostBase, PSModuleAnalysisCachePath: "" },
      }),
    ).toEqual(absent);
  });

  it("uses SystemRoot case-insensitively and defaults to C:\\Windows on Windows", function* () {
    const directory = "C:\\Temp\\elsewhere";
    const cacheDir = "C:\\Temp\\elsewhere-cache";

    expect(
      elsewhereEnv(directory, cacheDir, {
        platform: "win32",
        hostEnv: { SYSTEMROOT: "D:\\Win" },
      }),
    ).toMatchObject({
      PATH: "D:\\Win\\System32",
      SystemRoot: "D:\\Win",
    });

    expect(
      elsewhereEnv(directory, cacheDir, {
        platform: "win32",
        hostEnv: {},
      }),
    ).toMatchObject({
      PATH: "C:\\Windows\\System32",
      SystemRoot: "C:\\Windows",
    });
  });

  it("keeps POSIX environments isolated and ignores PSModuleAnalysisCachePath", function* () {
    const directory = "/tmp/elsewhere";
    const cacheDir = "/tmp/elsewhere-cache";
    const hostEnv = {
      PATH: "/usr/local/bin:/usr/bin",
      HOME: "/Users/someone",
      PSModuleAnalysisCachePath: "C:\\PSModuleAnalysisCachePath\\ModuleAnalysisCache",
    };

    for (const platform of ["darwin", "linux"]) {
      expect(elsewhereEnv(directory, cacheDir, { platform, hostEnv })).toEqual({
        PATH: directory,
        HOME: directory,
        TMPDIR: directory,
        BUN_INSTALL_CACHE_DIR: cacheDir,
        BUN_CONFIG_REGISTRY: "http://127.0.0.1:9/",
      });
    }
  });
});
