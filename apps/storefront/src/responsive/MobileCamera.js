import * as THREE from 'three';
import { STATIONS } from '../data/products.js';

/**
 * Perfil de Câmera Mobile First (Seção 6):
 * Enquadramento vertical com produto centralizado na metade superior-central,
 * preservando área limpa para o BottomSheet recolhível e respeitando aspect ratios
 * desde 320x568 até 430x932 (retrato e paisagem).
 */
export class MobileCameraProfile {
  constructor(exhibitions) {
    this.exhibitions = exhibitions;
    this.posA = new THREE.Vector3();
    this.lookA = new THREE.Vector3();
    this.posB = new THREE.Vector3();
    this.lookB = new THREE.Vector3();
  }

  getStationPose(stationIndex, viewport, isZoomed = false) {
    const anchor = this.exhibitions.getStationAnchor(stationIndex);
    const aspect = viewport?.aspect || 0.46;
    const isLandscape = aspect > 1.0;

    if (anchor.kind === 'intro') {
      return {
        position: new THREE.Vector3(0, 1.72, 2.85),
        lookAt: new THREE.Vector3(0, 1.88, -14.0),
        fov: isLandscape ? 50 : 60,
      };
    }

    if (anchor.kind === 'outro') {
      return {
        position: new THREE.Vector3(0, 1.85, anchor.z + (isLandscape ? 5.2 : 6.6)),
        lookAt: new THREE.Vector3(0, 2.12, anchor.z + 0.12),
        fov: isLandscape ? 48 : 58,
      };
    }

    const isLeft = anchor.side === 'left';
    // Recuo transversal calculado pela trigonometria do FOV horizontal em telas estreitas
    const baseOffsetFromCenter = isLandscape ? 0.55 : 1.72;
    const zoomedOffsetFromCenter = isLandscape ? -0.45 : 0.22;
    const camX = (isLeft ? 1 : -1) * (isZoomed ? zoomedOffsetFromCenter : baseOffsetFromCenter);

    // Eleva levemente o centro visual da peça acima do BottomSheet recolhido
    const lookY = isZoomed ? 2.16 : isLandscape ? 2.12 : 1.94;
    const camY = isZoomed ? 2.12 : 1.98;

    return {
      position: new THREE.Vector3(camX, camY, anchor.z + 0.18),
      lookAt: new THREE.Vector3(anchor.focusPoint.x, lookY, anchor.z),
      fov: isZoomed ? (isLandscape ? 40 : 48) : isLandscape ? 48 : 58,
    };
  }

  evaluateProgress(continuousStationProgress, viewport, isZoomed = false) {
    const last = STATIONS.length - 1;
    const clamped = THREE.MathUtils.clamp(continuousStationProgress, 0, last);
    const indexA = Math.floor(clamped);
    const indexB = Math.min(last, indexA + 1);
    const t = clamped - indexA;

    // Curva suave nos deslocamentos entre estações para sensação cinematográfica
    const smoothT = t * t * (3 - 2 * t);

    const poseA = this.getStationPose(indexA, viewport, indexA === Math.round(clamped) && isZoomed);
    const poseB = this.getStationPose(indexB, viewport, indexB === Math.round(clamped) && isZoomed);

    this.posA.copy(poseA.position);
    this.posB.copy(poseB.position);
    this.lookA.copy(poseA.lookAt);
    this.lookB.copy(poseB.lookAt);

    // Durante a transição entre duas paredes opostas, passa suavemente pelo eixo central dos arcos
    const midArcPull = Math.sin(smoothT * Math.PI);
    const position = this.posA.lerp(this.posB, smoothT);
    position.x *= 1 - 0.55 * midArcPull;

    const lookAt = this.lookA.lerp(this.lookB, smoothT);
    const fov = THREE.MathUtils.lerp(poseA.fov, poseB.fov, smoothT);

    return { position, lookAt, fov };
  }
}
