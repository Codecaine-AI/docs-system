// The inline-to-viewer motion of the image and HTML viewers: the framework-free core in
// transitions/viewer-motion.ts, which the AnimateViewer mount (transitions/useViewerMotion.ts)
// also drives. A Mount holds one `ViewerMotion` for as long as its element lives and calls
// `cancel` in its finalizer.
export { CLOSE_MS, makeViewerMotion, type ViewerCloseOptions, type ViewerMotion } from "../../transitions/viewer-motion";
