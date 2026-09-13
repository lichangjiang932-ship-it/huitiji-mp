#!/usr/bin/env node
// scripts/init-db.js · 一键建集合 + 索引 + 集合权限
//
// 自动化范围:
//   ✓ 创建全部集合 (核心: wrongs/books/papers/users/messages/reports + 内部集合, 清单见 db-schema.js)
//   ✓ 创建全部性能索引 (清单见 db-schema.js INDEXES)
//   ✓ 集合权限分级：业务数据 PRIVATE，敏感/内部状态 ADMINONLY
//   ✓ 幂等: 已存在的集合 / 索引会跳过, 不会重复建也不会出错; 权限重复设无副作用
//
// 注意:
//   ✗ users / ai_quota / papers_quota 三表新建的 UNIQUE 索引
//     若数据库已有 _openid 重复文档,会建索引失败
//     先在云开发控制台跑去重 SQL/聚合保留 createdAt 最新的一条再跑本脚本
//
// 不能自动化:
//   ✗ 微信公众平台 imgSecCheck / msgSecCheck (微信没开放 API)
//   ✗ contact.js 的 ENTITY_NAME / EMAIL / ICP (我不知道你的真值)
//
// 用法:
//   一次性: 到 https://console.cloud.tencent.com/cam/capi 拿 SecretId/SecretKey
//   PowerShell:
//     $env:TENCENTCLOUD_SECRETID  = "AKIDxxx..."
//     $env:TENCENTCLOUD_SECRETKEY = "yyy..."
//     $env:CB_ENV_ID = "cloud1-d1g5fya62f7319918"
//     node scripts/init-db.js
//   Git Bash:
//     export TENCENTCLOUD_SECRETID=AKIDxxx
//     export TENCENTCLOUD_SECRETKEY=yyy
//     export CB_ENV_ID=cloud1-d1g5fya62f7319918
//     node scripts/init-db.js            # 全量：集合+索引+权限
//     node scripts/init-db.js --acl-only # 只设置集合权限（补 ACL 收口）
//
// 退出码: 0 全成功 / 1 有失败

'use strict';

const fs = require('fs');
const path = require('path');
const { COLLECTIONS, INDEXES, COLLECTION_ACL, COLLECTION_SAFE_RULES } = require('./db-schema');

// ---------- 配置 ----------

// ---------- 鉴权 ----------

const secretId  = process.env.TENCENTCLOUD_SECRETID  || process.env.TCB_SECRET_ID;
const secretKey = process.env.TENCENTCLOUD_SECRETKEY || process.env.TCB_SECRET_KEY;

// envId: 优先环境变量, 否则读 cloudbaserc.json
let envId = process.env.CB_ENV_ID;
if (!envId) {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'cloudbaserc.json'), 'utf8'));
    envId = cfg.envId;
  } catch (_) {}
}

if (!secretId || !secretKey) {
  console.error('\x1b[31m缺鉴权\x1b[0m');
  console.error('  到 https://console.cloud.tencent.com/cam/capi 拿 SecretId 和 SecretKey');
  console.error('  然后设环境变量:');
  console.error('    PowerShell: $env:TENCENTCLOUD_SECRETID  = "AKIDxxx"');
  console.error('                $env:TENCENTCLOUD_SECRETKEY = "yyy"');
  console.error('    Git Bash:   export TENCENTCLOUD_SECRETID=AKIDxxx');
  console.error('                export TENCENTCLOUD_SECRETKEY=yyy');
  process.exit(1);
}
if (!envId) {
  console.error('\x1b[31m缺 envId\x1b[0m: 设 $env:CB_ENV_ID 或在 cloudbaserc.json 里填 envId');
  process.exit(1);
}

// ---------- 主流程 ----------

let CloudBase;
try {
  CloudBase = require('@cloudbase/manager-node');
} catch (e) {
  console.error('\x1b[31m缺依赖\x1b[0m: 跑一下 npm install (会装 @cloudbase/manager-node)');
  process.exit(1);
}

const manager = new CloudBase({ secretId, secretKey, envId });
const db = manager.database;

// 命令行参数
const PRUNE = process.argv.includes('--prune') || process.env.PRUNE === '1';
// --acl-only：只跑第 3 步权限设置。用于「代码已部署、补 ACL 收口」的场景
// （例如 2026-09 五个用户数据集合从 PRIVATE 收紧为本人只读安全规则）。
const ACL_ONLY = process.argv.includes('--acl-only');

function ok(msg)   { console.log(`  \x1b[32m✓\x1b[0m ${msg}`); }
function skip(msg) { console.log(`  \x1b[90m=\x1b[0m ${msg}`); }
function fail(msg) { console.log(`  \x1b[31m✗\x1b[0m ${msg}`); }

async function pruneStaleIndexes() {
  console.log('\n\x1b[1;36m==> 0/3 清理过时索引 (--prune)\x1b[0m');
  // 白名单: 每个集合该有的索引名
  const wanted = {};
  for (const [coll, idxName] of INDEXES) {
    if (!wanted[coll]) wanted[coll] = new Set();
    wanted[coll].add(idxName);
  }
  // 检查范围: 新建集合 + 历史集合 (含 wrongs/books/papers/users/messages 等)
  const collectionsToCheck = [...new Set([
    ...COLLECTIONS,
    'wrongs', 'books', 'papers', 'users', 'messages', 'reports'
  ])];

  let dropped = 0;
  let failed = 0;
  for (const coll of collectionsToCheck) {
    let info;
    try {
      info = await db.describeCollection(coll);
    } catch (e) {
      // 集合不存在 / 描述失败, 跳
      continue;
    }
    // SDK 不同版本字段大小写有差, 兼容
    const indexes = info.IndexInfo || info.indexInfo || info.Indexes || info.indexes || [];
    if (!indexes.length) continue;
    const wantedSet = wanted[coll] || new Set();
    for (const idx of indexes) {
      const name = idx.IndexName || idx.Name || idx.name;
      if (!name) continue;
      // 默认主键索引不能删
      if (name === '_id_' || name === '_id') continue;
      if (wantedSet.has(name)) continue; // 在白名单, 保留
      // 不在白名单 → 删
      const keyDesc = (idx.MgoKeySchema && idx.MgoKeySchema.MgoIndexKeys)
        ? idx.MgoKeySchema.MgoIndexKeys.map(k => `${k.Name}:${k.Direction}`).join(', ')
        : '?';
      try {
        await db.updateCollection(coll, { DropIndexes: [{ IndexName: name }] });
        ok(`drop ${coll} . ${name}  [${keyDesc}]`);
        dropped++;
      } catch (e) {
        fail(`drop ${coll} . ${name}: ${(e && e.message) || String(e)}`);
        failed++;
      }
    }
  }
  if (dropped === 0 && failed === 0) {
    skip('没有过时索引可清理');
  } else {
    console.log(`\n  共删 ${dropped} 索引, ${failed} 失败`);
  }
  return failed;
}

async function ensureCollections() {
  console.log('\n\x1b[1;36m==> 1/3 建集合\x1b[0m');
  let failed = 0;
  for (const name of COLLECTIONS) {
    try {
      await db.createCollectionIfNotExists(name);
      ok(`${name} 就绪`);
    } catch (e) {
      // 老版本 SDK 没 createCollectionIfNotExists, 用 try/catch
      try {
        await db.createCollection(name);
        ok(`${name} 已创建`);
      } catch (e2) {
        const msg = (e2 && e2.message) || String(e2);
        if (/exists|已存在|已经存在|ResourceInUse/i.test(msg)) {
          skip(`${name} 已存在`);
        } else {
          fail(`${name}: ${msg}`);
          failed++;
        }
      }
    }
  }
  return failed;
}

async function ensureIndexes() {
  console.log('\n\x1b[1;36m==> 2/3 建索引\x1b[0m');
  let failed = 0;
  let created = 0;
  let skipped = 0;
  for (const entry of INDEXES) {
    const [coll, idxName, keys] = entry;
    const isUnique = entry[3] === true;
    try {
      // @cloudbase/manager-node 用 updateCollection.CreateIndexes 建索引
      await db.updateCollection(coll, {
        CreateIndexes: [{
          IndexName: idxName,
          MgoKeySchema: {
            MgoIndexKeys: keys.map(k => ({ Name: k.name, Direction: String(k.direction) })),
            MgoIsUnique: isUnique
          }
        }]
      });
      ok(`${coll} . ${idxName}${isUnique ? ' [UNIQUE]' : ''}`);
      created++;
    } catch (e) {
      const msg = (e && e.message) || String(e);
      if (/exists|已存在|duplicate|same name|IndexKeyAlreadyExists|IndexAlreadyExists/i.test(msg)) {
        skip(`${coll} . ${idxName} (已存在)`);
        skipped++;
      } else if (/CollectionNotExists|不存在|NamespaceNotFound/i.test(msg)) {
        fail(`${coll} . ${idxName}: 集合不存在, 上一步建集合应该 cover 它 - 检查`);
        failed++;
      } else {
        fail(`${coll} . ${idxName}: ${msg}`);
        failed++;
      }
    }
  }
  console.log(`\n  共 ${INDEXES.length} 索引: ${created} 新建, ${skipped} 跳过 (已存在), ${failed} 失败`);
  return failed;
}

// 用户业务集合不再用 PRIVATE（「仅创建者可读写」会把**写权限**也发给客户端，
// 改造客户端可绕过云函数的审核/限额直灌脏数据）：改为自定义安全规则——本人可读、
// 全员禁写，经 flexdb.ModifySafeRule 下发（控制台「安全规则」页签背后的接口，
// manager-node 无封装方法）。其余内部集合保持 ADMINONLY。
// 单个失败不阻塞其他集合, 失败的按提示到控制台手动粘贴规则即可。
async function ensureAcl() {
  console.log('\n\x1b[1;36m==> 3/3 设置集合权限 (业务数据 本人只读规则 / 内部状态 ADMINONLY)\x1b[0m');
  const svc = manager.commonService('tcb');
  const flexSvc = manager.commonService('flexdb');
  let failed = 0;
  for (const name of COLLECTIONS) {
    const rule = COLLECTION_SAFE_RULES[name];
    try {
      if (rule) {
        await flexSvc.call({
          Action: 'ModifySafeRule',
          Param: { EnvId: envId, CollectionName: name, Rule: JSON.stringify(rule) }
        });
        ok(`${name} → 本人可读/禁写 安全规则 ${JSON.stringify(rule)}`);
      } else {
        const aclTag = COLLECTION_ACL[name] || 'ADMINONLY';
        const aclLabel = aclTag === 'PRIVATE' ? '仅创建者可读写' : '仅管理员/云函数';
        await svc.call({
          Action: 'ModifyDatabaseACL',
          Param: { EnvId: envId, CollectionName: name, AclTag: aclTag }
        });
        ok(`${name} → ${aclLabel}`);
      }
    } catch (e) {
      if (rule) {
        fail(`${name}: ${(e && e.message) || String(e)} —— 请到控制台「数据库 → ${name} → 安全规则」手动设为 ${JSON.stringify(rule)}`);
      } else {
        fail(`${name}: ${(e && e.message) || String(e)} —— 请到控制台手动设为「仅管理员/云函数」`);
      }
      failed++;
    }
  }
  return failed;
}

(async () => {
  console.log(`\x1b[1m目标环境\x1b[0m: ${envId}`);
  if (PRUNE) console.log('\x1b[33m启用 --prune\x1b[0m: 不在白名单的索引将被删除');
  if (ACL_ONLY) console.log('\x1b[33m启用 --acl-only\x1b[0m: 跳过建集合/建索引，只设置集合权限');
  const f0 = PRUNE ? await pruneStaleIndexes() : 0;
  const f1 = ACL_ONLY ? 0 : await ensureCollections();
  const f2 = ACL_ONLY ? 0 : await ensureIndexes();
  const f3 = await ensureAcl();
  const total = f0 + f1 + f2 + f3;
  if (total === 0) {
    console.log('\n\x1b[1;32m✓ 数据库初始化完成\x1b[0m');
    console.log('\n剩下两件事 (官方无 API, 必须人工):');
    console.log('  1. 公众平台 → 接口设置 申请 imgSecCheck / msgSecCheck');
    console.log('  2. miniprogram/utils/contact.js 填真实主体信息');
    process.exit(0);
  } else {
    console.log(`\n\x1b[31m✗ 有 ${total} 项失败, 看上面错误信息\x1b[0m`);
    process.exit(1);
  }
})().catch(e => {
  console.error(`\n\x1b[31m脚本崩了\x1b[0m: ${e.message}`);
  console.error(e.stack);
  process.exit(1);
});
