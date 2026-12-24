// Chuẩn bị thư mục deploy-server tự chứa cho đóng gói Electron (Windows + Linux):
// 1) Giải tham chiếu (dereference) toàn bộ symlink/junction do `pnpm deploy` tạo ra
//    thành tệp và thư mục thật (hỗ trợ cả bố cục `.pnpm` lẫn bố cục phẳng/hoisted,
//    xử lý symlink lồng nhau và chặn vòng lặp).
// 2) Kiểm chứng các tệp bắt buộc tồn tại dưới dạng tệp thật và không còn symlink nào.
//
// Cách dùng:
//   node scripts/prepare-deploy-server.mjs [thư_mục_deploy]
//   node scripts/prepare-deploy-server.mjs --verify-only [thư_mục_deploy]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_DEPLOY_DIR = path.join(ROOT, "deploy-server");

export const REQUIRED_DEPLOY_FILES = [
  "dist/index.js",
  "package.json",
  "node_modules/fastify/package.json",
  "node_modules/@airbridge/shared/package.json",
  "node_modules/@airbridge/shared/dist/index.js",
];

const SLEEP_ARRAY = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  Atomics.wait(SLEEP_ARRAY, 0, 0, ms);
}

function isPathInside(parentReal, childReal) {
  const normalizedParent = process.platform === "win32" ? parentReal.toLowerCase() : parentReal;
  const normalizedChild = process.platform === "win32" ? childReal.toLowerCase() : childReal;
  const rel = path.relative(normalizedParent, normalizedChild);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function removeLink(linkPath) {
  try {
    fs.unlinkSync(linkPath);
  } catch (err) {
    // Trên Windows, directory junction cần rmdirSync thay vì unlinkSync.
    if (err && (err.code === "EPERM" || err.code === "EISDIR")) {
      fs.rmdirSync(linkPath);
    } else {
      throw err;
    }
  }
}

function rmWithRetry(targetPath) {
  fs.rmSync(targetPath, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
}

function renameWithRetry(fromPath, toPath) {
  let lastErr;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      fs.renameSync(fromPath, toPath);
      return;
    } catch (err) {
      lastErr = err;
      if (err && (err.code === "EPERM" || err.code === "EBUSY" || err.code === "EACCES")) {
        sleepSync(150 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

/** Đếm tổng số symlink/junction hiện có trong một cây thư mục (dùng lstat, không đi theo đích). */
function findSymlinks(rootDir) {
  const found = [];
  const stack = [rootDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    const entries = fs.readdirSync(dir);
    for (const name of entries) {
      const fullPath = path.join(dir, name);
      const st = fs.lstatSync(fullPath);
      if (st.isSymbolicLink()) {
        found.push(fullPath);
      } else if (st.isDirectory()) {
        stack.push(fullPath);
      }
    }
  }
  return found;
}

/** Liệt kê gói (cả @scope/pkg lẫn pkg thường) trong một thư mục kiểu node_modules. */
function listNodeModulesEntries(nmDir) {
  if (!fs.existsSync(nmDir)) return [];
  const out = [];
  for (const name of fs.readdirSync(nmDir)) {
    if (name.startsWith(".")) continue;
    const fullPath = path.join(nmDir, name);
    if (name.startsWith("@")) {
      const st = fs.lstatSync(fullPath);
      if (!st.isDirectory() || st.isSymbolicLink()) continue;
      for (const child of fs.readdirSync(fullPath)) {
        if (child.startsWith(".")) continue;
        out.push({ name: `${name}/${child}`, fullPath: path.join(fullPath, child) });
      }
    } else {
      out.push({ name, fullPath });
    }
  }
  return out;
}

/** Nhận diện bố cục pnpm cô lập: có node_modules/.pnpm/<gói>/node_modules/. */
function isPnpmIsolatedLayout(nmDir) {
  const pnpmDir = path.join(nmDir, ".pnpm");
  if (!fs.existsSync(pnpmDir)) return false;
  const st = fs.lstatSync(pnpmDir);
  if (!st.isDirectory() || st.isSymbolicLink()) return false;
  for (const name of fs.readdirSync(pnpmDir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const candidate = path.join(pnpmDir, name, "node_modules");
    if (fs.existsSync(candidate) && fs.lstatSync(candidate).isDirectory()) {
      return true;
    }
  }
  return false;
}

/** Sao chép tệp/thư mục thành bản thật, giải tham chiếu mọi symlink lồng nhau và chống vòng lặp. */
function copyRealTree(srcPath, destPath, ancestors, stats) {
  const lstat = fs.lstatSync(srcPath);
  if (lstat.isSymbolicLink()) {
    stats.symlinksDereferenced += 1;
    let targetStat;
    let targetReal;
    try {
      targetStat = fs.statSync(srcPath);
      targetReal = fs.realpathSync(srcPath);
    } catch (err) {
      throw new Error(`Symlink/junction bị gãy: ${srcPath} (${err.code ?? err.message})`);
    }
    if (ancestors.has(targetReal)) {
      throw new Error(`Phát hiện vòng lặp symlink: ${srcPath} -> ${targetReal}`);
    }
    if (targetStat.isDirectory()) {
      const nextAncestors = new Set(ancestors);
      nextAncestors.add(targetReal);
      copyRealDir(targetReal, destPath, nextAncestors, stats);
      return;
    }
    if (targetStat.isFile()) {
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.copyFileSync(targetReal, destPath);
      stats.filesCopied += 1;
      return;
    }
    throw new Error(`Đích symlink không được hỗ trợ: ${srcPath} -> ${targetReal}`);
  }
  if (lstat.isDirectory()) {
    const dirReal = fs.realpathSync(srcPath);
    if (ancestors.has(dirReal)) {
      throw new Error(`Phát hiện vòng lặp thư mục: ${srcPath} -> ${dirReal}`);
    }
    const nextAncestors = new Set(ancestors);
    nextAncestors.add(dirReal);
    copyRealDir(srcPath, destPath, nextAncestors, stats);
    return;
  }
  if (lstat.isFile()) {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(srcPath, destPath);
    stats.filesCopied += 1;
  }
}

function copyRealDir(srcDir, destDir, ancestors, stats) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const name of fs.readdirSync(srcDir)) {
    copyRealTree(path.join(srcDir, name), path.join(destDir, name), ancestors, stats);
  }
}

/**
 * Chuyển bố cục `.pnpm` sang `node_modules` phẳng + lồng phiên bản xung đột toàn tệp thật.
 * Giữ nguyên đúng độ phân giải module của Node khi có nhiều phiên bản cùng tên gói
 * (ví dụ `pngjs@5` vs `pngjs@6`, `fast-uri@3` vs `fast-uri@4`, `fastify-plugin@5` vs `6`)
 * và bỏ qua liên kết tự trỏ ra ngoài thư mục deploy (vd `@airbridge/server -> apps/server`).
 */
function materializePnpmNodeModules(deployDir, deployReal, stats) {
  const nmDir = path.join(deployDir, "node_modules");
  const pnpmReal = fs.realpathSync(path.join(nmDir, ".pnpm"));
  const initialSymlinks = findSymlinks(nmDir).length;

  /** @type {Map<string, string>} */
  const topLevel = new Map();

  // 1) Gói phụ thuộc trực tiếp ở tầng trên cùng của node_modules/.
  for (const entry of listNodeModulesEntries(nmDir)) {
    let targetReal;
    try {
      targetReal = fs.realpathSync(entry.fullPath);
    } catch (err) {
      throw new Error(`Gói trực tiếp bị gãy symlink: ${entry.fullPath} (${err.code ?? err.message})`);
    }
    topLevel.set(entry.name, targetReal);
  }

  // 2) Các gói nâng (hoisted) do pnpm đặt trong node_modules/.pnpm/node_modules/.
  const hoistedNmDir = path.join(nmDir, ".pnpm", "node_modules");
  for (const entry of listNodeModulesEntries(hoistedNmDir)) {
    let targetReal;
    try {
      targetReal = fs.realpathSync(entry.fullPath);
    } catch (err) {
      throw new Error(`Symlink trong .pnpm/node_modules bị gãy: ${entry.fullPath} (${err.code ?? err.message})`);
    }
    if (!isPathInside(deployReal, targetReal)) {
      // Bỏ qua symlink trỏ ngược ra ngoài deploy-server (vd @airbridge/server -> apps/server).
      stats.skippedExternalLinks += 1;
      continue;
    }
    if (!topLevel.has(entry.name)) {
      topLevel.set(entry.name, targetReal);
    }
  }

  const stagingDir = path.join(deployDir, `.node_modules-staging-${process.pid}-${Date.now()}`);
  rmWithRetry(stagingDir);
  fs.mkdirSync(stagingDir, { recursive: true });

  /**
   * Sao chép một gói vào destPkgDir và bổ sung node_modules lồng cho các dependency
   * cùng cấp trong .pnpm có phiên bản khác với phiên bản mà chuỗi cha đang cung cấp.
   * @param {string} pkgName
   * @param {string} srcRealDir
   * @param {string} destPkgDir
   * @param {Array<Map<string, string>>} scopeChain
   * @param {Set<string>} visitedStack
   */
  function materializePackage(pkgName, srcRealDir, destPkgDir, scopeChain, visitedStack) {
    if (visitedStack.has(srcRealDir)) {
      return;
    }
    const copyStats = { symlinksDereferenced: 0, filesCopied: 0 };
    copyRealTree(srcRealDir, destPkgDir, new Set([deployReal]), copyStats);
    stats.filesCopied += copyStats.filesCopied;
    stats.packagesMaterialized += 1;

    if (!isPathInside(pnpmReal, srcRealDir)) {
      return;
    }
    const siblingNmDir = pkgName.startsWith("@")
      ? path.dirname(path.dirname(srcRealDir))
      : path.dirname(srcRealDir);
    if (path.basename(siblingNmDir) !== "node_modules") {
      return;
    }

    /** @type {Map<string, string>} */
    const overrides = new Map();
    for (const dep of listNodeModulesEntries(siblingNmDir)) {
      if (dep.name === pkgName) continue;
      let depReal;
      try {
        depReal = fs.realpathSync(dep.fullPath);
      } catch (err) {
        throw new Error(
          `Dependency symlink bị gãy (${pkgName} -> ${dep.name}): ${dep.fullPath} (${err.code ?? err.message})`,
        );
      }
      if (!isPathInside(deployReal, depReal)) {
        stats.skippedExternalLinks += 1;
        continue;
      }
      let inheritedReal;
      for (let i = scopeChain.length - 1; i >= 0; i -= 1) {
        const hit = scopeChain[i].get(dep.name);
        if (hit !== undefined) {
          inheritedReal = hit;
          break;
        }
      }
      if (inheritedReal !== depReal) {
        overrides.set(dep.name, depReal);
      }
    }

    if (overrides.size === 0) return;

    const nextScopeChain = [...scopeChain, overrides];
    const nextVisited = new Set(visitedStack);
    nextVisited.add(srcRealDir);
    for (const [depName, depReal] of overrides) {
      stats.nestedOverrides += 1;
      const nestedDest = path.join(destPkgDir, "node_modules", ...depName.split("/"));
      materializePackage(depName, depReal, nestedDest, nextScopeChain, nextVisited);
    }
  }

  try {
    const baseScope = [topLevel];
    for (const [pkgName, srcRealDir] of topLevel) {
      const destPkgDir = path.join(stagingDir, ...pkgName.split("/"));
      materializePackage(pkgName, srcRealDir, destPkgDir, baseScope, new Set());
    }
    rmWithRetry(nmDir);
    renameWithRetry(stagingDir, nmDir);
    stats.symlinksDereferenced += Math.max(0, initialSymlinks - stats.skippedExternalLinks);
  } catch (err) {
    rmWithRetry(stagingDir);
    throw err;
  }
}

/** Giải tham chiếu tại chỗ mọi symlink/junction còn lại trong cây thư mục. */
export function dereferenceTree(dirPath, ancestors = null, stats = null) {
  const effectiveStats = stats ?? { symlinksDereferenced: 0, filesCopied: 0 };
  const rootReal = fs.realpathSync(dirPath);
  const activeAncestors = ancestors ?? new Set([rootReal]);

  for (const name of fs.readdirSync(dirPath)) {
    const entryPath = path.join(dirPath, name);
    const lst = fs.lstatSync(entryPath);
    if (lst.isSymbolicLink()) {
      effectiveStats.symlinksDereferenced += 1;
      let targetStat;
      let targetReal;
      try {
        targetStat = fs.statSync(entryPath);
        targetReal = fs.realpathSync(entryPath);
      } catch (err) {
        throw new Error(`Symlink/junction bị gãy: ${entryPath} (${err.code ?? err.message})`);
      }
      if (activeAncestors.has(targetReal)) {
        throw new Error(`Phát hiện vòng lặp symlink: ${entryPath} -> ${targetReal}`);
      }
      const tmpPath = `${entryPath}.__deref_tmp_${process.pid}_${Date.now()}__`;
      rmWithRetry(tmpPath);
      try {
        if (targetStat.isFile()) {
          fs.copyFileSync(targetReal, tmpPath);
          effectiveStats.filesCopied += 1;
        } else if (targetStat.isDirectory()) {
          const nextAncestors = new Set(activeAncestors);
          nextAncestors.add(targetReal);
          copyRealDir(targetReal, tmpPath, nextAncestors, effectiveStats);
        } else {
          throw new Error(`Đích symlink không được hỗ trợ: ${entryPath} -> ${targetReal}`);
        }
        removeLink(entryPath);
        renameWithRetry(tmpPath, entryPath);
      } catch (err) {
        rmWithRetry(tmpPath);
        throw err;
      }
    } else if (lst.isDirectory()) {
      const childReal = fs.realpathSync(entryPath);
      if (activeAncestors.has(childReal)) {
        throw new Error(`Phát hiện vòng lặp thư mục: ${entryPath} -> ${childReal}`);
      }
      const nextAncestors = new Set(activeAncestors);
      nextAncestors.add(childReal);
      dereferenceTree(entryPath, nextAncestors, effectiveStats);
    }
  }
  return effectiveStats;
}

/** Kiểm tra một đường dẫn tương đối phải tồn tại là tệp thật và không đi qua bất kỳ symlink nào. */
function assertRealFile(deployDir, relPath) {
  const parts = relPath.split("/");
  let cur = deployDir;
  for (let i = 0; i < parts.length; i += 1) {
    cur = path.join(cur, parts[i]);
    if (!fs.existsSync(cur)) {
      throw new Error(`Thiếu tệp bắt buộc trong gói server: ${relPath}`);
    }
    const st = fs.lstatSync(cur);
    if (st.isSymbolicLink()) {
      throw new Error(`Đường dẫn bắt buộc vẫn là symlink/junction: ${relPath} (tại ${cur})`);
    }
    const isLast = i === parts.length - 1;
    if (isLast && !st.isFile()) {
      throw new Error(`Đường dẫn bắt buộc không phải tệp thường: ${relPath}`);
    }
    if (!isLast && !st.isDirectory()) {
      throw new Error(`Thư mục cha không hợp lệ cho ${relPath}: ${cur}`);
    }
  }
}

/** Xác minh deployDir có đủ tệp thật bắt buộc và 0 symlink/junction. */
export function verifyDeployServer(deployDir) {
  const resolvedDir = path.resolve(deployDir);
  if (!fs.existsSync(resolvedDir) || !fs.lstatSync(resolvedDir).isDirectory()) {
    throw new Error(`Thư mục deploy không tồn tại hoặc không phải thư mục: ${resolvedDir}`);
  }

  const required = new Set(REQUIRED_DEPLOY_FILES);
  const pkgJsonPath = path.join(resolvedDir, "package.json");
  if (fs.existsSync(pkgJsonPath) && fs.lstatSync(pkgJsonPath).isFile()) {
    const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8"));
    if (pkg && typeof pkg.dependencies === "object" && pkg.dependencies !== null) {
      for (const depName of Object.keys(pkg.dependencies)) {
        required.add(`node_modules/${depName}/package.json`);
      }
    }
  }

  const verifiedFiles = [];
  for (const relPath of required) {
    assertRealFile(resolvedDir, relPath);
    verifiedFiles.push(relPath);
  }

  const remaining = findSymlinks(resolvedDir);
  if (remaining.length > 0) {
    const sample = remaining
      .slice(0, 10)
      .map((p) => path.relative(resolvedDir, p))
      .join(", ");
    throw new Error(
      `Vẫn còn ${remaining.length} symlink/junction trong ${resolvedDir}: ${sample}${remaining.length > 10 ? "…" : ""}`,
    );
  }

  return { verifiedFiles, remainingSymlinks: 0 };
}

/** Giải tham chiếu toàn bộ deployDir rồi xác minh đầu ra. */
export function prepareDeployServer(deployDir = DEFAULT_DEPLOY_DIR) {
  const resolvedDir = path.resolve(deployDir);
  if (!fs.existsSync(resolvedDir) || !fs.lstatSync(resolvedDir).isDirectory()) {
    throw new Error(`Thư mục deploy không tồn tại: ${resolvedDir}`);
  }
  const deployReal = fs.realpathSync(resolvedDir);
  const nmDir = path.join(resolvedDir, "node_modules");
  const stats = {
    deployDir: resolvedDir,
    mode: "dereference",
    symlinksDereferenced: 0,
    packagesMaterialized: 0,
    nestedOverrides: 0,
    filesCopied: 0,
    skippedExternalLinks: 0,
  };

  if (fs.existsSync(nmDir) && isPnpmIsolatedLayout(nmDir)) {
    stats.mode = "pnpm-materialize";
    materializePnpmNodeModules(resolvedDir, deployReal, stats);
  }

  // Luôn quét giải tham chiếu phần còn lại (kể cả khi dùng node-linker=hoisted hoặc symlink ngoài node_modules).
  dereferenceTree(resolvedDir, new Set([deployReal]), stats);

  const verified = verifyDeployServer(resolvedDir);
  return {
    ...stats,
    verifiedCount: verified.verifiedFiles.length,
    remainingSymlinks: verified.remainingSymlinks,
  };
}

function main() {
  const args = process.argv.slice(2);
  let verifyOnly = false;
  let targetDir = DEFAULT_DEPLOY_DIR;

  for (const arg of args) {
    if (arg === "--verify-only") {
      verifyOnly = true;
    } else if (!arg.startsWith("-")) {
      targetDir = path.resolve(arg);
    } else {
      throw new Error(`Tham số không hợp lệ: ${arg}`);
    }
  }

  if (verifyOnly) {
    const res = verifyDeployServer(targetDir);
    console.log(
      `[prepare-deploy-server] OK (verify-only): ${targetDir} — đã xác minh ${res.verifiedFiles.length} tệp bắt buộc, 0 symlink/junction còn lại.`,
    );
    return;
  }

  const res = prepareDeployServer(targetDir);
  console.log(
    `[prepare-deploy-server] OK (${res.mode}): ${res.deployDir}` +
      ` — symlinks dereferenced: ${res.symlinksDereferenced}` +
      `, packages materialized: ${res.packagesMaterialized}` +
      ` (nested overrides: ${res.nestedOverrides})` +
      `, files copied: ${res.filesCopied}` +
      `, external links skipped: ${res.skippedExternalLinks}` +
      `, required files verified: ${res.verifiedCount}` +
      `, remaining symlinks: ${res.remainingSymlinks}`,
  );
}

const isEntrypoint = (() => {
  if (!process.argv[1]) return false;
  const argvPath = path.resolve(process.argv[1]);
  const selfPath = fileURLToPath(import.meta.url);
  return process.platform === "win32"
    ? argvPath.toLowerCase() === selfPath.toLowerCase()
    : argvPath === selfPath;
})();

if (isEntrypoint) {
  try {
    main();
  } catch (err) {
    console.error(`[prepare-deploy-server] FAIL: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
