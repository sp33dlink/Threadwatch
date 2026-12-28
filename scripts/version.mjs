// Threadwatch's version. A build of the released commit (tag v<package.json version>, no local changes) is that
// version; anything else is a pre-release of the next patch version with a small build number: the commits since
// the release plus 4 for every day since it (one per 6 h, so a long pause still counts up), e.g. 0.3.2-PRE-14. Local changes
// count as one more commit.
// THREADWATCH_VERSION overrides it (Docker builds: the image has no .git). Without git it's package.json's version.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export function buildVersion(root) {
  if (process.env.THREADWATCH_VERSION) return process.env.THREADWATCH_VERSION;
  let v; try { v = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version; } catch { return null; }
  const git = (...a) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  let commits, since, dirty;
  try {
    if (!fs.existsSync(path.join(root, ".git"))) return v;
    const tag = "v" + v;
    dirty = git("status", "--porcelain", "--untracked-files=no") !== "";
    commits = Number(git("rev-list", "--count", `${tag}..HEAD`));
    since = Number(git("log", "-1", "--format=%ct", tag)) * 1000;
  } catch { return v; }
  if (!commits && !dirty) return v;
  const [maj, min, pat] = v.split("-")[0].split(".").map(n => parseInt(n, 10) || 0);
  const build = commits + (dirty ? 1 : 0) + Math.max(0, Math.floor((Date.now() - since) / 216e5))   // 4 a day;
  return `${maj}.${min}.${pat + 1}-PRE-${build}`;
}
