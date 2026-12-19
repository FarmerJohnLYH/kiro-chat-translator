"""Generate a reproducible helper ZIP. No weights are added to the ZIP."""
import argparse
from hashlib import sha256
import json
import math
from pathlib import Path
import re
import zipfile

HERE = Path(__file__).resolve().parent
BASE = 'https://github.com/FarmerJohnLYH/kiro-chat-translator/releases/download/'


def require(test, why):
    if not test:
        raise ValueError(why)


def build(manifest, modelfile, license_file, dest):
    spec = json.loads(Path(manifest).read_text(encoding='utf-8'))
    release, model, digest, parts = (spec[key] for key in ('release','model','sha256','parts'))
    require(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,79}', release), 'Invalid release tag')
    require(model in ('qwen3:4b', 'qwen3:8b'), 'Unsupported model tag')
    require(re.fullmatch('[0-9a-f]{64}', digest), 'Expected a lowercase SHA-256 digest')
    require(isinstance(parts, list) and 1 <= len(parts) <= 16, 'Invalid number of parts')
    size, label = model[-2:], 'qwen' + model[-2]
    urls = BASE + release
    for i, part in enumerate(parts, 1):
        require(part['name'] == f'qwen3-{size}-q4_k_m.gguf.part{i:03d}', 'Invalid part name or order')
        require(re.fullmatch('[0-9a-f]{64}', part['sha256']), 'Invalid part digest')
        require(type(part['bytes']) is int and 0 < part['bytes'] < 2**31, 'Invalid part size')
    total = sum(p['bytes'] for p in parts)
    data = Path(modelfile).read_bytes()
    text = data.decode('utf-8')
    require(re.findall(r'(?im)^\s*FROM\s+(\S+)', text) == ['./model.gguf'], 'Expected only FROM ./model.gguf')
    require(not re.search('(?im)^\\s*ADAPTER\\s+', text), 'External adapters are not supported')
    license_bytes = Path(license_file).read_bytes()
    require(license_bytes.strip(), 'Missing license')
    constants = dict(BASE=urls, MODEL=model, SHA=digest, PROFILE=label,
                     COUNT=len(parts), SIZE=f'{total/1e9:.2f}', SPACE=math.ceil(3*total/1e9)+1,
                     MODSHA=sha256(data).hexdigest())
    files = {}
    for name in ('Import.command', 'Import.cmd'):
        windows = name.endswith('cmd')
        start = 'call :part' if windows else 'part'
        suffix = '\nif errorlevel 1 goto :end' if windows else ''
        commands = [f'{start} "{part["name"]}" "{part["sha256"]}" "{i}"{suffix}' for i, part in enumerate(parts, 1)]
        args = dict(constants, PARTS='\n'.join(commands), JOIN='+'.join(f'"%KT_PART{i}%"' for i in range(1,len(parts)+1)))
        template = (HERE / (name+'.in')).read_text(encoding='utf-8')
        result = re.sub('@([A-Z]+)@',lambda m: str(args[m[1]]), template)
        files[name] = (result.replace('\n','\r\n') if windows else result).encode('utf-8')

    files['Modelfile'] = data
    files['LICENSE.txt'] = license_bytes
    files['manifest.json'] = (json.dumps(spec, indent=2, sort_keys=True)+'\n').encode()
    lines = '\n'.join(p['name'] for p in parts)
    source = f'https://ollama.com/library/qwen3:{size}-q4_K_M'
    files['README.txt'] = f'''Kiro Chat Translator · Qwen3 {size.upper()} · Q4_K_M

请先在运行翻译扩展的电脑上安装并启动 Ollama（https://ollama.com/download）。
若扩展装在 SSH 远端，请在远端 Linux 执行下面的 Linux 步骤。无需管理员权限。
下载约 {constants['SIZE']} GB。请准备至少 {constants['SPACE']} GB 的可用磁盘空间。

1. 将 ZIP 完整解压到可写目录。不要直接在压缩包里运行。
2. Windows 双击 Import.cmd。macOS 或 Linux 请在该目录的终端运行 bash Import.command。
3. 等待下载、校验和导入完成。打开 Kiro 或 VS Code 设置，搜索
   kiroTranslate.translationProfile，选择 {label}。本机 Ollama 服务需持续运行。
4. 选择一条英文回复，点击消息下方的翻译按钮。若提示已回退到内置模型，请检查
   Ollama 是否在同一台机器运行、模型名称和可用内存。设置改回 fast 可用内置翻译。

已有同名模型时不会覆盖。相同权重也可能使用不同模板。要保留已有模型，请先自行备份。
脚本使用本机 127.0.0.1:11434，不会向 GitHub 发送聊天内容或要求登录。
只从项目的官方 Release 下载，运行前可对照该 Release 的 SHA-256 校验安装 ZIP。

离线导入
请从以下页面把这些分卷全部下载到脚本旁边，文件名不要改，不用自行拼接。
https://github.com/FarmerJohnLYH/kiro-chat-translator/releases/tag/{release}
{lines}

脚本优先读取同目录的文件，只从上述版本下载缺失的分卷。
如需完全禁用下载，在运行前设置环境变量 KT_OFFLINE=1。
Windows 命令提示符使用 set KT_OFFLINE=1，Linux 和 macOS 使用 KT_OFFLINE=1 bash Import.command。
离线机器也需要事先安装 Ollama。导入成功后可将分卷移到备份盘。

Qwen Team · Apache License 2.0，详见 LICENSE.txt
模型来源 {source}
模型文件按字节分卷，合并后权重不变。使用配套的 Modelfile 创建本机别名 {model}。
完整 GGUF 文件 SHA-256
{digest}
'''.encode('utf-8-sig')
    with zipfile.ZipFile(dest,'w') as z:
        for name, content in sorted(files.items()):
            info = zipfile.ZipInfo(name)
            info.create_system = 3
            info.external_attr = (0o100755 if name.startswith('Import.') else 0o100644) << 16
            z.writestr(info, content, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    return sha256(Path(dest).read_bytes()).hexdigest()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ('manifest','modelfile','license_file','dest'):
        parser.add_argument(key, type=Path)
    args = parser.parse_args()
    print(build(**vars(args)), args.dest)
