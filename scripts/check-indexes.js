#!/usr/bin/env node
/**
 * 数据库索引检查脚本
 *
 * 从 scripts/db-schema.js 读取和 init-db.js 相同的集合/索引配置，生成部署检查清单。
 *
 * 使用方式：
 *   node scripts/check-indexes.js
 *   node scripts/check-indexes.js --format=json
 */

const { COLLECTIONS, INDEXES } = require('./db-schema');

function fieldsOf(keys) {
  return keys.map(k => `${k.name}:${k.direction}`).join(', ');
}

function indexesByCollection() {
  const indexes = {};
  for (const name of COLLECTIONS) {
    indexes[name] = indexes[name] || [];
  }
  for (const [collection, indexName, keys, unique] of INDEXES) {
    indexes[collection] = indexes[collection] || [];
    indexes[collection].push({
      name: indexName,
      fields: fieldsOf(keys),
      unique: unique === true
    });
  }
  return indexes;
}

// 生成检查清单
function generateChecklist(indexes) {
  const checklist = [];

  for (const [collection, indexList] of Object.entries(indexes)) {
    checklist.push(`## ${collection} 集合索引检查`);
    checklist.push('');

    if (indexList.length === 0) {
      checklist.push('- [ ] 集合存在（无额外索引）');
      checklist.push('');
      continue;
    }

    indexList.forEach((index, i) => {
      const fields = index.fields.split(', ').map(f => f.trim());
      const fieldsDesc = fields.map(f => {
        if (f.endsWith(':1')) return `${f.replace(':1', '')} 升序`;
        if (f.endsWith(':-1')) return `${f.replace(':-1', '')} 降序`;
        return f;
      }).join(', ');

      checklist.push(`${i + 1}. [ ] ${index.name}${index.unique ? ' [UNIQUE]' : ''}`);
      checklist.push(`    - 字段: ${fieldsDesc}`);
      checklist.push(`    - 用途: ${getIndexPurpose(collection, index.fields)}`);
      checklist.push('');
    });
  }

  return checklist.join('\n');
}

// 获取索引用途描述
function getIndexPurpose(collection, index) {
  const purposes = {
    wrongs: {
      '_openid:1, grade:1, subject:1, createdAt:-1': '按用户、年级、科目和时间排序查询错题',
      '_openid:1, grade:1, bookId:1, createdAt:-1': '按用户、年级、错题本和时间排序查询',
      '_openid:1, bookId:1, createdAt:-1': '错题本详情页按错题本查询',
      '_openid:1, subject:1, createdAt:-1': '错题页按科目查询（年级在内存过滤）',
      '_openid:1, gradeBase:1, createdAt:-1': '按基础年级查询（如"高一"包含"高一上"和"高一下"）',
      '_openid:1, lastPracticeAt:-1': '按最后练习时间排序',
      '_id:1, _openid:1': '按 id + owner 验证错题归属'
    },
    books: {
      '_openid:1, grade:1, sort:1, createdAt:-1': '按用户、年级和排序值查询错题本',
      '_openid:1, name:1': '按错题本名称查询'
    },
    papers: {
      '_openid:1, grade:1, createdAt:-1': '按用户、年级和时间查询试卷',
      '_openid:1, subject:1, createdAt:-1': '按用户、科目和时间查询试卷',
      '_id:1, _openid:1': '按 id + owner 验证试卷归属'
    },
    messages: {
      '_openid:1, read:1, createdAt:-1': '按用户、已读状态和时间查询消息'
    },
    users: {
      '_openid:1': '按用户ID查询用户档案'
    },
    vipOrders: {
      '_openid:1, status:1, createdAt:-1': '按用户、订单状态和时间查询VIP订单'
    },
    ai_quota: {
      '_openid:1, date:1': '按用户和日期限制每日额度'
    },
    error_log: {
      '_openid:1, at:-1': '按用户查看错误日志',
      'type:1, at:-1': '按错误类型排查问题'
    },
    papers_quota: {
      '_openid:1': '按用户维护试卷总量额度'
    }
  };

  return purposes[collection]?.[index] || '优化查询性能';
}

// 生成JSON格式输出
function generateJsonOutput(indexes) {
  const result = {
    timestamp: new Date().toISOString(),
    collections: []
  };

  for (const [collection, indexList] of Object.entries(indexes)) {
    result.collections.push({
      name: collection,
      indexes: indexList.map(index => ({
        name: index.name,
        fields: index.fields,
        description: getIndexPurpose(collection, index.fields),
        unique: index.unique,
        checked: false
      }))
    });
  }

  return JSON.stringify(result, null, 2);
}

// 主函数
function main() {
  const indexes = indexesByCollection();
  const totalIndexes = Object.values(indexes).reduce((sum, arr) => sum + arr.length, 0);

  // 根据参数选择输出格式
  const format = process.argv.includes('--format=json') ? 'json' : 'markdown';

  if (format === 'json') {
    console.log(generateJsonOutput(indexes));
  } else {
    console.log('# 数据库索引检查清单');
    console.log(`生成时间: ${new Date().toLocaleString('zh-CN')}`);
    console.log(`总索引数: ${totalIndexes}`);
    console.log('');

    const checklist = generateChecklist(indexes);
    console.log(checklist);

    console.log('');
    console.log('## 使用说明');
    console.log('1. 在微信开发者工具中打开云开发控制台');
    console.log('2. 进入「数据库」->「集合」');
    console.log('3. 对每个集合，点击「索引管理」');
    console.log('4. 对照本清单逐一检查索引是否已创建');
    console.log('5. 缺失的索引请点击「添加索引」创建');
    console.log('');
    console.log('注意：索引创建需要时间，请耐心等待');
  }
}

if (require.main === module) {
  main();
}

module.exports = { indexesByCollection, generateChecklist, generateJsonOutput };
