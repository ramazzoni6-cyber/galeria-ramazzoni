import * as THREE from 'three';
import { STATIONS } from '../data/products.js';

/**
 * Perfil de Câmera Desktop e Tablet Largo (Seção 6):
 * Enquadramento panorâmico com composição assimétrica para acomodar o ProductCard
 * lateral sem obstruir a moldura 3D nem a perspectiva dos arcos sequenciais.
 */
export class DesktopCameraProfile {
  constructor(exhibitions) {
    this.exhibitions = exhibitions;
  }

  getStationPose(stationIndex, viewport, isZoomed = false) {
    const anchor = this.exhibitions.getStationAnchor(stationIndex);

    if (anchor.kind === 'intro') {
      return {
        position: new THREE.Vector3(0, 1.78, 3.1),
        lookAt: new THREE.Vector3(0, 1.92, -16.5),
        fov: 48,
      };
    }

    if (anchor.kind === 'outro') {
      return {
        position: new THREE.Vector3(0.35, 1.88, anchor.z + 5.6),
        lookAt: new THREE.Vector3(0.35, 2.18, anchor.z + 0.1),
        fov: 46,
      };
    }

    const isLeft = anchor.side === 'left';
    const camX = (isLeft ? 1 : -1) * (isZoomed ? 0.15 : 0.92);
    const camZ = anchor.z + (isZoomed ? 1.15 : 2.15);

    // Desloca sutilmente o ponto de olhar para manter o quadro livre do ProductCard lateral oposto
    const lateralCompositionShiftZ = isZoomed ? 0.0 : -0.42;

    return {
      position: new THREE.Vector3(camX, 2.04, camZ),
      lookAt: new THREE.Vector3(
        anchor.focusPoint.x,
        2.14,
        anchor.z + lateralCompositionShiftZ
      ),
      fov: isZoomed ? 39 : 46,
    };
  }

  evaluateProgress(continuousStationProgress, viewport, isZoomed = false) {
    const last = STATIONS.length - 1;
    const clamped = THREE.MathUtils.clamp(continuousStationProgress, 0, last);
    const indexA = Math.floor(clamped);
    const indexB = Math.min(last, indexA + 1);
    const t = clamped - indexA;
    const smoothT = t * t * (3 - 2 * t);

    const nearest = Math.round(clamped);
    const poseA = this.getStationPose(indexA, viewport, indexA === nearest && isZoomed);
    const poseB = this.getStationPose(indexB, viewport, indexB === nearest && isZoomed);

    const midArcPull = Math.sin(smoothT * Math.PI);
    const position = poseA.position.clone().lerp(poseB.position, smoothT);
    position.x *= 1 - 0.65 * midArcPull;

    const lookAt = poseA.lookAt.clone().lerp(poseB.lookAt, smoothT);
    const fov = THREE.MathUtils.lerp(poseA.fov, poseB.fov, smoothT);

    return { position, lookAt, fov };
  }
}
