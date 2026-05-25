#!/usr/bin/env node
/**
 * 数据库索引检查脚本
 * 
 * 从 DEPLOY.md 中提取索引要求，生成检查清单供部署时验证
 * 
 * 使用方式：
 *   node scripts/check-indexes.js
 *   node scripts/check-indexes.js --format=json
 */

const fs = require('fs');
const path = require('path');

// 从 DEPLOY.md 中解析索引配置
function parseIndexesFromDeployMd(content) {
  const indexes = {};
  const lines = content.split('\n');
  let currentCollection = null;
  let collectingIndexes = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    
    // 检测集合标题
    if (line.startsWith('### `') && line.includes('`')) {
      const match = line.match(/### `([^`]+)`/);
      if (match) {
        currentCollection = match[1];
        collectingIndexes = true;
        indexes[currentCollection] = [];
      }
      continue;
    }
    
    // 检测索引行
    if (collectingIndexes && currentCollection && line.startsWith('- `')) {
      const match = line.match(/- `([^`]+)`/);
      if (match) {
        indexes[currentCollection].push(match[1]);
      }
    }
    
    // 检测集合列表结束
    if (collectingIndexes && line === '### 一键创建(微信开发者工具控制台)') {
      collectingIndexes = false;
      currentCollection = null;
    }
  }
  
  return indexes;
}

// 生成检查清单
function generateChecklist(indexes) {
  const checklist = [];
  
  for (const [collection, indexList] of Object.entries(indexes)) {
    if (indexList.length === 0) continue;
    
    checklist.push(`## ${collection} 集合索引检查`);
    checklist.push('');
    
    indexList.forEach((index, i) => {
      const fields = index.split(', ').map(f => f.trim());
      const fieldsDesc = fields.map(f => {
        if (f.endsWith(':1')) return `${f.replace(':1', '')} 升序`;
        if (f.endsWith(':-1')) return `${f.replace(':-1', '')} 降序`;
        return f;
      }).join(', ');
      
      checklist.push(`${i + 1}. [ ] 索引: ${index}`);
      checklist.push(`    - 字段: ${fieldsDesc}`);
      checklist.push(`    - 用途: ${getIndexPurpose(collection, index)}`);
      checklist.push('');
    });
  }
  
  return checklist.join('\n');
}

// 获取索引用途描述
function getIndexPurpose(collection, index) {
  const purposes = {
    'wrongs': {
      '_openid:1, grade:1, subject:1, createdAt:-1': '按用户、年级、科目和时间排序查询错题',
      '_openid:1, grade:1, bookId:1, createdAt:-1': '按用户、年级、错题本和时间排序查询',
      '_openid:1, bookId:1, createdAt:-1': '错题本详情页按错题本查询',
      '_openid:1, subject:1, createdAt:-1': '错题页按科目查询（年级在内存过滤）',
      '_openid:1, gradeBase:1, createdAt:-1': '按基础年级查询（如"高一"包含"高一上"和"高一下"）',
      '_openid:1, lastPracticeAt:-1': '按最后练习时间排序'
    },
    'books': {
      '_openid:1, grade:1, sort:1, createdAt:-1': '按用户、年级和排序值查询错题本',
      '_openid:1, name:1': '按错题本名称查询'
    },
    'papers': {
      '_openid:1, grade:1, createdAt:-1': '按用户、年级和时间查询试卷',
      '_openid:1, subject:1, createdAt:-1': '按用户、科目和时间查询试卷'
    },
    'messages': {
      '_openid:1, read:1, createdAt:-1': '按用户、已读状态和时间查询消息'
    },
    'users': {
      '_openid:1': '按用户ID查询用户档案'
    },
    'vipOrders': {
      '_openid:1, status:1, createdAt:-1': '按用户、订单状态和时间查询VIP订单'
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
    if (indexList.length === 0) continue;
    
    const collectionInfo = {
      name: collection,
      indexes: indexList.map(index => ({
        fields: index,
        description: getIndexPurpose(collection, index),
        checked: false
      }))
    };
    
    result.collections.push(collectionInfo);
  }
  
  return JSON.stringify(result, null, 2);
}

// 主函数
function main() {
  const deployMdPath = path.join(__dirname, '..', 'DEPLOY.md');
  
  if (!fs.existsSync(deployMdPath)) {
    console.error('错误: DEPLOY.md 文件不存在');
    process.exit(1);
  }
  
  const content = fs.readFileSync(deployMdPath, 'utf-8');
  const indexes = parseIndexesFromDeployMd(content);
  
  // 检查是否有索引数据
  const totalIndexes = Object.values(indexes).reduce((sum, arr) => sum + arr.length, 0);
  if (totalIndexes === 0) {
    console.warn('警告: 未在 DEPLOY.md 中找到索引配置');
    console.log('请确保 DEPLOY.md 中包含正确的索引配置格式');
    process.exit(0);
  }
  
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

module.exports = { parseIndexesFromDeployMd, generateChecklist };