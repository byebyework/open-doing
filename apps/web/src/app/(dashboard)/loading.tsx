// WHY: (dashboard)/ 层的边界只在「文档加载」路径出骨架（probe5 DOC_HAS_SKEL=true）；
// 客户端导航的差分响应会裁剪共享段内容，骨架改由目标分叉段的 loading.tsx
// 携带（space/personal/* 与 space/[teamSlug]/* 各模块目录），实现共享本组件。
export { default } from "@/components/ui/RouteLoadingSkeleton";
