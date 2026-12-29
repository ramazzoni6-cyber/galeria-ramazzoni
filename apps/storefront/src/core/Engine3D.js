// Pacote da Galeria 3D (Three.js + GSAP). A loja abre no catálogo e só baixa este módulo
// quando o cliente pede a Galeria 3D (botão ou ?mode=3d), o que deixa a primeira visita bem mais leve.
export { GalleryScene } from './Scene.js';
export { GalleryCamera } from './Camera.js';
export { GalleryRenderer } from './Renderer.js';
export { GalleryArchitecture } from '../gallery/Architecture.js';
export { GalleryLighting } from '../gallery/Lighting.js';
export { GalleryExhibitions } from '../gallery/Exhibitions.js';
export { FPSMonitor } from '../performance/FPSMonitor.js';
export { QualityManager } from '../performance/QualityManager.js';
export { AdaptiveResolution } from '../performance/AdaptiveResolution.js';
export { AssetLoader } from '../performance/AssetLoader.js';
export { ScrollController } from '../navigation/ScrollController.js';
export { TouchController } from '../responsive/TouchController.js';
export { MobileCameraProfile } from '../responsive/MobileCamera.js';
export { DesktopCameraProfile } from '../responsive/DesktopCamera.js';
