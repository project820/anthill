# Used by deployment and both launchers, even when Node is unavailable.
# AFLOW_LOCALE overrides the terminal locale for this invocation.
aflow_install_locale() {
  local tag
  tag=${AFLOW_LOCALE:-${LC_ALL:-${LC_MESSAGES:-${LANG:-en}}}}
  tag=$(printf '%s' "${tag%%[.@]*}" | LC_ALL=C tr '[:upper:]_' '[:lower:]-')
  case "$tag" in
    ko|ko-*) printf '%s' ko ;;
    ja|ja-*) printf '%s' ja ;;
    zh-hans|zh-hans-*) printf '%s' zh-Hans ;;
    zh-hant|zh-hant-*|zh-tw|zh-tw-*|zh-hk|zh-hk-*|zh-mo|zh-mo-*) printf '%s' zh-Hant ;;
    zh|zh-*) printf '%s' zh-Hans ;;
    es|es-*) printf '%s' es ;;
    fr|fr-*) printf '%s' fr ;;
    *) printf '%s' en ;;
  esac
}

aflow_install_message() {
  local message
  case "$(aflow_install_locale):$1" in
    ko:node) message='Node 22.13 이상을 찾지 못했습니다. nodejs.org에서 설치하거나 AFLOW_NODE에 node 경로를 지정해 주세요.' ;;
    en:node) message='Node 22.13 or later was not found. Install it from nodejs.org or set AFLOW_NODE to the path to node.' ;;
    ja:node) message='Node 22.13 以降が見つかりません。nodejs.org からインストールするか、AFLOW_NODE に node のパスを指定してください。' ;;
    zh-Hans:node) message='未找到 Node 22.13 或更高版本。请从 nodejs.org 安装，或将 AFLOW_NODE 设为 node 的路径。' ;;
    zh-Hant:node) message='找不到 Node 22.13 或更新版本。請從 nodejs.org 安裝，或將 AFLOW_NODE 設為 node 的路徑。' ;;
    es:node) message='No se encontró Node 22.13 ni una versión posterior. Instálalo desde nodejs.org o indica la ruta de node en AFLOW_NODE.' ;;
    fr:node) message='Node 22.13 ou une version ultérieure est introuvable. Installez Node depuis nodejs.org ou indiquez le chemin de node dans AFLOW_NODE.' ;;
    ko:source) message='원본이 Agentic Flow 앱이 아닙니다' ;;
    en:source) message='The source folder does not contain the Agentic Flow app' ;;
    ja:source) message='コピー元に Agentic Flow アプリがありません' ;;
    zh-Hans:source) message='源文件夹中没有 Agentic Flow 应用' ;;
    zh-Hant:source) message='來源資料夾中沒有 Agentic Flow 應用程式' ;;
    es:source) message='La carpeta de origen no contiene la aplicación Agentic Flow' ;;
    fr:source) message='Le dossier source ne contient pas l’application Agentic Flow' ;;
    ko:build) message='화면이 아직 없습니다. 원본 폴더에서 npm run build를 한 뒤 다시 실행하세요.' ;;
    en:build) message='The web interface has not been built. Run npm run build in the source folder, then try again.' ;;
    ja:build) message='画面がまだビルドされていません。コピー元で npm run build を実行してから、もう一度お試しください。' ;;
    zh-Hans:build) message='尚未构建网页界面。请在源文件夹运行 npm run build，再重试。' ;;
    zh-Hant:build) message='尚未建置網頁介面。請在來源資料夾執行 npm run build，再試一次。' ;;
    es:build) message='La interfaz web aún no está compilada. Ejecuta npm run build en la carpeta de origen y vuelve a intentarlo.' ;;
    fr:build) message='L’interface web n’a pas encore été compilée. Exécutez npm run build dans le dossier source, puis réessayez.' ;;
    ko:destination) message='배포 대상이 예상한 폴더가 아닙니다' ;;
    en:destination) message='The destination is not the expected folder' ;;
    ja:destination) message='配置先が想定したフォルダと異なります' ;;
    zh-Hans:destination) message='部署目标不是预期的文件夹' ;;
    zh-Hant:destination) message='部署目的地不是預期的資料夾' ;;
    es:destination) message='El destino no es la carpeta esperada' ;;
    fr:destination) message='Le dossier de destination ne correspond pas au dossier attendu' ;;
    ko:files) message='배포 대상에 다른 파일이 있습니다' ;;
    en:files) message='The destination contains other files' ;;
    ja:files) message='配置先に別のファイルがあります' ;;
    zh-Hans:files) message='部署目标中有其他文件' ;;
    zh-Hant:files) message='部署目的地有其他檔案' ;;
    es:files) message='La carpeta de destino contiene otros archivos' ;;
    fr:files) message='Le dossier de destination contient d’autres fichiers' ;;
    ko:port) message='다른 서버가 4848 주소를 쓰고 있습니다. 터미널에서 켠 Anthill이라면 control+C로 끈 뒤 다시 실행하세요.' ;;
    en:port) message='Another server is using port 4848. If Anthill is running in Terminal, stop it with control+C and try again.' ;;
    ja:port) message='別のサーバーがポート 4848 を使用しています。ターミナルで Anthill が動いている場合は control+C で停止し、もう一度お試しください。' ;;
    zh-Hans:port) message='端口 4848 已被其他服务器占用。如果 Anthill 正在终端中运行，请按 control+C 停止后重试。' ;;
    zh-Hant:port) message='連接埠 4848 已被其他伺服器使用。如果 Anthill 正在終端機中執行，請按 control+C 停止後再試一次。' ;;
    es:port) message='Otro servidor usa el puerto 4848. Si Anthill está abierto en Terminal, detenlo con control+C y vuelve a intentarlo.' ;;
    fr:port) message='Un autre serveur utilise le port 4848. Si Anthill tourne dans Terminal, arrêtez-le avec control+C, puis réessayez.' ;;
    ko:stop) message='지금까지 만든 보드를 옮기려면 켜 둔 Anthill을 먼저 꺼 주세요. 터미널에서 control+C를 누른 뒤 다시 실행하세요.' ;;
    en:stop) message='Stop Anthill before moving your boards. Press control+C in Terminal, then try again.' ;;
    ja:stop) message='ボードを移す前に Anthill を停止してください。ターミナルで control+C を押してからもう一度お試しください。' ;;
    zh-Hans:stop) message='迁移看板前请先关闭 Anthill。在终端按 control+C 后重试。' ;;
    zh-Hant:stop) message='移轉看板前請先關閉 Anthill。在終端機按 control+C 後再試一次。' ;;
    es:stop) message='Cierra Anthill antes de migrar tus tableros. Pulsa control+C en Terminal y vuelve a intentarlo.' ;;
    fr:stop) message='Arrêtez Anthill avant de déplacer vos tableaux. Appuyez sur control+C dans Terminal, puis réessayez.' ;;
    ko:copied) message='지금까지 만든 보드를 옮겨 담았습니다. 원본은 그대로 있습니다' ;;
    en:copied) message='Existing boards were copied. The originals are still in' ;;
    ja:copied) message='既存のボードをコピーしました。元データの場所' ;;
    zh-Hans:copied) message='已复制现有看板。原始数据仍在' ;;
    zh-Hant:copied) message='已複製現有看板。原始資料仍在' ;;
    es:copied) message='Se copiaron los tableros existentes. Los originales siguen en' ;;
    fr:copied) message='Les tableaux existants ont été copiés. Les originaux sont toujours dans' ;;
    ko:unopened) message='앱은 복사했지만 Anthill이 아직 열리지 않습니다. 이유는 이 기록에 있습니다' ;;
    en:unopened) message='The app was copied, but Anthill has not opened. Check the log' ;;
    ja:unopened) message='アプリをコピーしましたが、Anthill がまだ起動していません。ログを確認してください' ;;
    zh-Hans:unopened) message='已复制应用，但 Anthill 尚未启动。请查看日志' ;;
    zh-Hant:unopened) message='已複製應用程式，但 Anthill 尚未啟動。請查看記錄' ;;
    es:unopened) message='Se copió la aplicación, pero Anthill aún no se ha iniciado. Consulta el registro' ;;
    fr:unopened) message='L’application a été copiée, mais Anthill ne démarre pas encore. Consultez le journal' ;;
    ko:done) message='배포 완료' ;;
    en:done) message='Deployment complete' ;;
    ja:done) message='配置が完了しました' ;;
    zh-Hans:done) message='部署完成' ;;
    zh-Hant:done) message='部署完成' ;;
    es:done) message='Despliegue completado' ;;
    fr:done) message='Déploiement terminé' ;;
    ko:data) message='보드와 파일은 이 폴더에 있습니다' ;;
    en:data) message='Boards and files are stored in' ;;
    ja:data) message='ボードとファイルの保存先' ;;
    zh-Hans:data) message='看板和文件存放在' ;;
    zh-Hant:data) message='看板和檔案存放在' ;;
    es:data) message='Los tableros y los archivos se guardan en' ;;
    fr:data) message='Les tableaux et fichiers sont enregistrés dans' ;;
    ko:url) message='여는 주소' ;;
    en:url) message='Open' ;;
    ja:url) message='開くアドレス' ;;
    zh-Hans:url) message='访问地址' ;;
    zh-Hant:url) message='開啟網址' ;;
    es:url) message='Dirección de acceso' ;;
    fr:url) message='Adresse d’accès' ;;
    *) return 2 ;;
  esac
  if [ "$#" -gt 1 ]; then
    printf '%s: %s\n' "$message" "$2"
  else
    printf '%s\n' "$message"
  fi
}
