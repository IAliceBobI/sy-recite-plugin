import { resolve } from "path";
import { defineConfig, type Plugin, type Rolldown } from "vite";
import minimist from "minimist";
import { viteStaticCopy } from "vite-plugin-static-copy";
import livereload from "rollup-plugin-livereload";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import fg from "fast-glob";

const args = minimist(process.argv.slice(2));
const isWatch = args.watch || args.w || false;
const devDistDir = process.env.SYPLUGINDIR ? process.env.SYPLUGINDIR + "/sy-recite-plugin" : "build";
const distDir = devDistDir;

// 产物只能是单文件的第二道闸。下面 output 里的 codeSplitting: false 拦的是「被拆包」，但有一种情况它拦不住——Rolldown 照样会
// 另吐一个分块文件：几处懒导入各自牵进一个模块、这些模块和引用方绕成循环、而那几句懒导入所在的代码在这个插件里没人用、
// 被整个裁掉的时候（2026-12-19 实证：仿写、工作台的产物里多出 flashApi-*.cjs——里面是番茄共享库的 flashMode、flashCardMarkDom，
// 入口里搜不到它的文件名，是个没人加载的死文件；番茄、渐进里那段代码有人用，就不出）。这里在写盘前看一眼：入口没引用到的
// 分块直接丢掉；入口真引用到了分块＝还是被拆包了，让构建报错停下，别把一个装不上的插件发出去。
function singleFileOnly(): Plugin {
  return {
    name: "sy-single-file-only",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter((item): item is Rolldown.OutputChunk => item.type === "chunk");
      const entries = chunks.filter((chunk) => chunk.isEntry);
      for (const chunk of chunks) {
        if (chunk.isEntry) continue;
        if (entries.some((entry) => entry.code.includes(chunk.fileName))) {
          this.error(`产物被拆包了：入口引用到了分块 ${chunk.fileName}。思源只把 index.js 发给前端，分块拿不到、插件装不上`);
        }
        delete bundle[chunk.fileName];
      }
    },
  };
}

export default defineConfig({
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "src"),
    },
  },

  plugins: [
    svelte(),
    singleFileOnly(),
    viteStaticCopy({
      targets: [
        { src: "./README*.md", dest: "./" },
        { src: "./icon.png", dest: "./" },
        { src: "./preview.png", dest: "./" },
        // 群组二维码（QQ 频道 + 飞书群合并压缩图，tools/gen-group-qr.mjs 生成）
        { src: "./group-qr.png", dest: "./" },
        { src: "./plugin.json", dest: "./" },
        { src: "./src/i18n/**", dest: "./i18n/" },
        // AI 说明书（内核 agent 不自动发现插件目录 skills——官方只扫 workspace/storage/ai 与
        // ~/.agents/skills 两根；打包供文件浏览型 AI 客户端发现+用户手动装入）。
        // 目录整拷：`**/*` glob 会把子目录文件平铺出重复副本（□5 实测）
        { src: "./skills", dest: "./" },
      ],
    }),
  ],

  define: {
    "process.env.DEV_MODE": `"${isWatch}"`,
    "process.env.NODE_ENV": JSON.stringify(process.env.NODE_ENV),
  },

  build: {
    outDir: distDir,
    emptyOutDir: false,
    sourcemap: false,
    minify: isWatch ? false : "esbuild",

    lib: {
      entry: resolve(import.meta.dirname, "src/index.ts"),
      fileName: "index",
      formats: ["cjs"],
    },

    rollupOptions: {
      plugins: [
        ...(isWatch
          ? [
            livereload(devDistDir),
            {
              name: "watch-external",
              async buildStart() {
                const files = await fg([
                  "src/i18n/*.json",
                  "./plugin.json",
                ]);
                for (const file of files) {
                  this.addWatchFile(file);
                }
              },
            },
          ]
          : []),
      ],

      external: ["siyuan", "process", "fs", "fs/promises", "os", "path", "util", "child_process"],

      output: {
        entryFileNames: "[name].js",
        // 产物只能是单文件：思源内核只把 index.js 发给前端，拆出去的分块浏览器拿不到、整个插件挂不上。
        // 这边打包时也带着番茄共享库，共享库里一有懒导入就跟着被拆（12-17 实证：refDocUtils 的懒导入
        // 把仿写的产物拆成了 logUtils-*.cjs 等）。Rolldown 默认拆包，以前没拆只是碰巧，这里明写关掉；
        // 关掉以后还剩的那一种情况由上面的 singleFileOnly 兜着。
        codeSplitting: false,
        assetFileNames: (assetInfo) => {
          if (assetInfo.name === "style.css") {
            return "index.css";
          }
          return assetInfo.name;
        },
      },
    },
  },
});
