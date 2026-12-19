set -e
/tmp/ide/code --disable-gpu --no-sandbox --skip-welcome --skip-release-notes --disable-workspace-trust --disable-updates --remote-debugging-port=9222 --user-data-dir=/tmp/ide-data --extensions-dir=/tmp/addons --extensionDevelopmentPath=/tmp/dev/extension --extensionTestsPath="$PWD/test/desktop/probe.cjs" /tmp/project >/tmp/ide.log 2>&1 &
pid=$!
trap 'tail -50 /tmp/ide.log; cat /tmp/report || true; kill "$pid" 2>/dev/null || true' EXIT
cat inline/bridge.js >test/desktop/bridge.cjs; echo "module.exports=chatTranslatorBridge;" >>test/desktop/bridge.cjs
node test/desktop/drive.cjs
