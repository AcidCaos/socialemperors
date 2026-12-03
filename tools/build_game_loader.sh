#!/bin/sh
set -eu
: "${FFDEC_JAR:?Set FFDEC_JAR to ffdec.jar from JPEXS FFDec 26.6.0}"
cd "$(dirname "$0")/.."
java -Xmx1024m -jar "$FFDEC_JAR" -replace assets/flash/SELoader.swf assets/flash/SELoaderSettings.swf loader.SELoader client/loader/SELoader.as
python3 tools/update_loader_manifest.py
