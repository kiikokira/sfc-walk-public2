# GitHub Pages公開手順（詳細）

## 先に知っておくこと

この公開方法では、リポジトリとWebサイトがインターネット上で誰でも見られる状態になります。GitHub FreeでGitHub Pagesを使う場合、リポジトリはPublicにする必要があります。個人情報、非公開コード、再配布許諾が不明な地図画像を入れないでください。

## 1. ZIPを展開

`SFC_WALK_GITHUB_PAGES_UPLOAD.zip` を展開します。`index.html` と `src` フォルダが同じ階層にあることを確認します。

## 2. GitHubで公開リポジトリを作成

https://github.com/new を開き、Repository nameに `sfc-walk-public` と入力します。Publicを選択して作成します。README、.gitignore、Licenseは最初は追加しないでください（ローカルZIP内にREADMEがあります）。

## 3. ファイルをPush

展開した `SFC_WALK_PUBLIC` フォルダをPowerShellで開き、以下を1行ずつ実行します。`USERNAME` は自分のGitHubユーザー名に変更します。

```powershell
git init -b main
git add .
git commit -m "Publish SFC WALK public preview"
git remote add origin https://github.com/USERNAME/sfc-walk-public.git
git push -u origin main
```

GitHub認証画面が出たら、GitHub公式の認証画面で手続きします。パスワードやトークンをチャットや他人に渡さないでください。

## 4. Pagesを有効化

GitHubリポジトリのSettings → Pages → Build and deploymentで次を設定します。

- Source: Deploy from a branch
- Branch: main
- Folder: /(root)

Saveを押します。

## 5. URLを開く

数分後に `https://USERNAME.github.io/sfc-walk-public/` をSafariで開きます。iPhoneはHTTPSでアクセスできます。

## 6. 公開後の確認

1. 最初の画面が表示されるか。
2. 「キャンパスを表示」でCesium画面が出るか。
3. 建物・地形の読み込み状態が成功になるか。
4. 一人称モードに切り替え、左スティックと右スワイプが反応するか。
5. Safariを再読込しても起動するか。

建物・地形APIの取得エラーやWebGLエラーが出た場合は、その画面のスクリーンショットとSafariのエラー内容を記録してください。
