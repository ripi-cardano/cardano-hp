# cardano-hp

りぴ（RIPI）のサイト。カルダノのステークプール JSP と DRep の紹介ページです。

- Astro（TypeScript）で作った静的サイト。GitHub Actions でビルドして GitHub Pages に公開します。
- プールと DRep の数字は、ビルドのたびに Koios（カルダノの公開データ）から取り直します。毎日 07:10（日本時間）に自動で再ビルドします。取得に失敗したときは、`src/data/site.json` に残っている前回の値を使います。
- 配色・書体は `src/styles/site.css` の先頭にまとめてあります。

```
npm install
npm run dev     # 手元で確認
npm run build   # データ取得 → dist/ に出力
```
