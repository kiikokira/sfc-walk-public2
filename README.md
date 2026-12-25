# SFC WALK — public preview

慶應義塾大学 湘南藤沢キャンパス周辺を、CesiumJS・藤沢市PLATEAU建築物LOD1・PLATEAU Terrain・国土地理院タイルで表示する一人称視点ブラウザ試作です。

## 公開方法（GitHub Pages）

1. GitHubで新しい **Public** repository（例：`sfc-walk-public`）を作成する。
2. このZIPを展開し、展開したフォルダ内で次を実行する。

```bash
git init -b main
git add .
git commit -m "Publish SFC WALK public preview"
git remote add origin https://github.com/USERNAME/sfc-walk-public.git
git push -u origin main
```

`USERNAME` はGitHubのユーザー名に置き換える。

3. GitHub repositoryの **Settings → Pages** を開く。
4. **Build and deployment → Source** で **Deploy from a branch** を選ぶ。
5. Branchを `main`、Folderを `/(root)` に設定してSave。
6. 公開先は `https://USERNAME.github.io/sfc-walk-public/`。

このプロジェクトは静的HTML/JS/CSSのため、npm buildは不要。GitHub Pagesの反映には数分かかる場合があります。

## 公開版で同梱していないもの

会話で提供された慶應キャンパス地図PDF・鳥瞰図・AED参考図は、インターネット上での再配布許諾を確認できていないため、この公開用ZIPには含めていません。アプリ内の「構内図」から慶應公式マップページへ移動できます。

## 制約

- SFC周辺建物の基本モデルは藤沢市PLATEAUのLOD1で、窓・入口・外壁詳細は保証しません。
- 実際の通行可能経路・立入可否・AED現況を保証するナビゲーションではありません。
- PLATEAU配信API、PLATEAU Terrain、CesiumJS CDN、国土地理院タイルの外部通信が必要です。現在の公開API応答・iPhone/Android実機表示は、公開先で別途確認してください。
- CesiumJS 1.148.1をCDNから読み込みます。

## データ表示・帰属

アプリ内のCesiumクレジット表示を残してください。地理院タイルとPLATEAUの表示クレジット・各データ利用条件に従ってください。
