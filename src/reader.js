'use strict';

const { randomBytes } = require('node:crypto');

function htmlFor(resource, origin) {
  const nonce = randomBytes(18).toString('hex');
  return [
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; base-uri \'none\'; form-action \'none\'; style-src ' + origin + ' \'unsafe-inline\'; font-src ' + origin + '; script-src \'nonce-' + nonce + '\'">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<link rel="stylesheet" href="' + resource('katex.min.css') + '">',
    '<link rel="stylesheet" href="' + resource('reader.css') + '">',
    '<title>中文翻译</title></head><body>',
    '<header><div id="meta"><button id="pick" title="选择其他回复"><span id="title"></span><span aria-hidden="true">⌄</span></button>',
    '<button id="engine" title="选择翻译模型或实测排序" aria-label="选择翻译模型或实测排序"></button></div>',
    '<div class="toolbar"><div class="tabs" role="group" aria-label="显示方式">',
    '<button data-mode="zh">译文</button><button data-mode="source">原文</button><button data-mode="both">对照</button></div>',
    '<button id="language" title="选择翻译目标语言">目标语言</button><button id="copy" title="以纯文本复制，保留公式的 TeX 源码">复制</button>',
    '<button id="stop" hidden>取消</button></div>',
    '<div id="progress" hidden><div></div></div></header>',
    '<p id="notice" role="status" aria-live="polite"></p>',
    '<div id="actions"><button class="primary" id="latest">翻译最新回复</button>',
    '<button id="history">选择回复</button><button id="clipboard">翻译剪贴板</button></div>',
    '<main id="content"></main>',
    '<script nonce="' + nonce + '" src="' + resource('reader.js') + '"></script></body></html>'
  ].join('');
}

module.exports = { htmlFor };

