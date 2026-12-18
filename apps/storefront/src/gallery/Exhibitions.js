import * as THREE from 'three';
import { GALLERY_METRICS } from './Architecture.js';
import {
  PRODUCTS,
  STATIONS,
  getExhibitionMediaForColor,
  getProductById,
} from '../data/products.js';

function createPlaqueTexture(stationCode, title, isProvisional) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#151210';
    ctx.fillRect(0, 0, 512, 160);

    ctx.strokeStyle = '#c8a45d';
    ctx.lineWidth = 3;
    ctx.strokeRect(10, 10, 492, 140);

    ctx.fillStyle = '#c8a45d';
    ctx.font = '600 18px system-ui, sans-serif';
    ctx.fillText(`EXPOSIÇÃO ${stationCode}`, 30, 48);

    ctx.fillStyle = '#f4f0e8';
    ctx.font = '500 32px Georgia, "Times New Roman", serif';
    ctx.fillText(title, 30, 92);

    ctx.fillStyle = isProvisional ? '#d8b26e' : '#a89c8d';
    ctx.font = '15px system-ui, sans-serif';
    ctx.fillText(
      isProvisional ? 'Fotografia oficial pendente · Ramazzoni' : 'Curadoria Fotográfica 3:4 · Ramazzoni',
      30,
      128
    );
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class GalleryExhibitions {
  constructor({ assetLoader }) {
    this.assetLoader = assetLoader;
    this.group = new THREE.Group();
    this.group.name = 'RamazzoniExhibitions';
    this.interactiveMeshes = [];
    this.stationAnchors = new Map();
    this.photoMeshesByProduct = new Map();
    this.activeColorByProduct = new Map();
    this.activeUrlByProduct = new Map();
    this.requestSeqByProduct = new Map();

    // Abertura padronizada 3:4 (1.56m / 2.08m = 0.75) conforme Guia Fotográfico Seção 3.1 e 9
    this.maxPhotoOpeningWidth = 1.56;
    this.maxPhotoOpeningHeight = 2.08;
    this.currentProfileId = 'balanced';
    this.currentAnisotropy = 2;

    this.buildFrames();
  }

  resolveThreeTextureUrl(media, profileId = this.currentProfileId) {
    if (!media) return null;
    if (profileId === 'economy') {
      return media.threeCompactSrc || media.threeStandardSrc || media.fallbackSrc;
    }
    if (profileId === 'ultra') {
      return media.threeHighSrc || media.threeStandardSrc || media.fallbackSrc;
    }
    return media.threeStandardSrc || media.threeHighSrc || media.fallbackSrc;
  }

  buildFrames() {
    // Entrada (Estação 00)
    this.stationAnchors.set(0, {
      stationIndex: 0,
      kind: 'intro',
      focusPoint: new THREE.Vector3(0, 2.05, -15.2),
      z: 2.6,
      side: 'center',
    });

    const nicheMat = new THREE.MeshStandardMaterial({
      color: 0x15120f,
      roughness: 0.9,
      metalness: 0.05,
    });

    const goldFrameMat = new THREE.MeshStandardMaterial({
      color: 0xc8a45d,
      roughness: 0.3,
      metalness: 0.85,
    });

    const matboardPbrMat = new THREE.MeshStandardMaterial({
      color: 0xf1ede5,
      roughness: 0.94,
      metalness: 0.0,
    });

    // Fundo interno 3:4 em #F1EDE5 puro (toneMapped: false) para fusão contínua com o fundo off-white da foto
    const photoBackplateMat = new THREE.MeshBasicMaterial({
      color: 0xf1ede5,
      toneMapped: false,
    });

    const nicheGeo = new THREE.BoxGeometry(0.08, 3.2, 2.52);
    const outerFrameGeo = new THREE.BoxGeometry(0.11, 2.44, 1.92);
    const matboardGeo = new THREE.PlaneGeometry(1.76, 2.28);
    const openingBackplateGeo = new THREE.PlaneGeometry(
      this.maxPhotoOpeningWidth,
      this.maxPhotoOpeningHeight
    );
    const plaqueGeo = new THREE.PlaneGeometry(0.66, 0.21);

    PRODUCTS.forEach((product, idx) => {
      const zPos = GALLERY_METRICS.exhibitionBaysZ[idx];
      const isLeft = product.gallerySide === 'left';
      const wallX = isLeft ? -GALLERY_METRICS.wallHalfWidth : GALLERY_METRICS.wallHalfWidth;
      const inwardDir = isLeft ? 1 : -1;
      const rotationY = isLeft ? Math.PI / 2 : -Math.PI / 2;

      const defaultColorId = product.colors[0]?.id || null;
      this.activeColorByProduct.set(product.id, defaultColorId);

      const stationGroup = new THREE.Group();
      stationGroup.position.set(wallX + inwardDir * 0.04, GALLERY_METRICS.frameCenterY, zPos);

      // Nicho arquitetônico escuro
      const niche = new THREE.Mesh(nicheGeo, nicheMat);
      stationGroup.add(niche);

      // Moldura dourada escovada 3:4
      const outerFrame = new THREE.Mesh(outerFrameGeo, goldFrameMat);
      outerFrame.position.x = inwardDir * 0.045;
      outerFrame.castShadow = true;
      outerFrame.receiveShadow = true;
      stationGroup.add(outerFrame);

      // Passe-partout de museu
      const matboard = new THREE.Mesh(matboardGeo, matboardPbrMat);
      matboard.position.x = inwardDir * 0.103;
      matboard.rotation.y = rotationY;
      stationGroup.add(matboard);

      // Abertura 3:4 padronizada (#F1EDE5)
      const backplate = new THREE.Mesh(openingBackplateGeo, photoBackplateMat);
      backplate.position.x = inwardDir * 0.107;
      backplate.rotation.y = rotationY;
      stationGroup.add(backplate);

      // Plano fotográfico sRGB fiel à cor real da peça (sem deformação)
      const initialMedia = getExhibitionMediaForColor(product, defaultColorId);
      const aspect =
        initialMedia && initialMedia.width && initialMedia.height
          ? initialMedia.width / initialMedia.height
          : 0.75;
      const { width, height } = this.computeContainedDimensions(aspect);

      const photoGeo = new THREE.PlaneGeometry(width, height);
      const photoMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        toneMapped: false,
      });

      const photoMesh = new THREE.Mesh(photoGeo, photoMat);
      photoMesh.position.x = inwardDir * 0.111;
      photoMesh.rotation.y = rotationY;
      photoMesh.userData = {
        stationIndex: product.stationIndex,
        productId: product.id,
      };
      stationGroup.add(photoMesh);

      this.interactiveMeshes.push(photoMesh);
      this.photoMeshesByProduct.set(product.id, photoMesh);

      // Placa museológica
      const plaqueTex = createPlaqueTexture(
        product.stationCode,
        product.name,
        product.isProvisionalPhoto
      );
      const plaqueMat = new THREE.MeshBasicMaterial({
        map: plaqueTex,
        toneMapped: false,
      });
      const plaqueMesh = new THREE.Mesh(plaqueGeo, plaqueMat);
      plaqueMesh.position.set(inwardDir * 0.05, -1.42, 0);
      plaqueMesh.rotation.y = rotationY;
      stationGroup.add(plaqueMesh);

      this.group.add(stationGroup);

      this.stationAnchors.set(product.stationIndex, {
        stationIndex: product.stationIndex,
        productId: product.id,
        kind: 'exhibition',
        side: product.gallerySide,
        z: zPos,
        focusPoint: new THREE.Vector3(
          wallX + inwardDir * 0.12,
          GALLERY_METRICS.frameCenterY,
          zPos
        ),
      });
    });

    // Encerramento (última estação)
    const last = STATIONS.length - 1;
    this.stationAnchors.set(last, {
      stationIndex: last,
      kind: 'outro',
      side: 'center',
      z: GALLERY_METRICS.endWallZ,
      focusPoint: new THREE.Vector3(0, 2.22, GALLERY_METRICS.endWallZ + 0.15),
    });
  }

  computeContainedDimensions(aspect) {
    let width = this.maxPhotoOpeningWidth;
    let height = width / aspect;

    if (height > this.maxPhotoOpeningHeight) {
      height = this.maxPhotoOpeningHeight;
      width = height * aspect;
    }

    return { width, height };
  }

  async loadProgressiveTextures({ profileId = 'balanced', anisotropy = 2 } = {}) {
    this.currentProfileId = profileId;
    this.currentAnisotropy = anisotropy;
    if (!this.assetLoader || PRODUCTS.length === 0) return;

    // 1. Carrega prioritariamente a primeira exposição (Estação 01 — Piloto Moletom Gola)
    const firstProduct = PRODUCTS[0];
    await this.setProductColorVariant(
      firstProduct.id,
      this.activeColorByProduct.get(firstProduct.id)
    );

    // 2. Pré-carrega progressivamente as demais estações
    for (const prod of PRODUCTS.slice(1)) {
      this.setProductColorVariant(prod.id, this.activeColorByProduct.get(prod.id));
    }
  }

  async setProductColorVariant(productId, colorId) {
    const product = getProductById(productId);
    if (!product || !this.assetLoader) return;

    const effectiveColorId = colorId || product.colors[0]?.id;
    this.activeColorByProduct.set(productId, effectiveColorId);

    const media = getExhibitionMediaForColor(product, effectiveColorId);
    const targetUrl = this.resolveThreeTextureUrl(media, this.currentProfileId);
    const previousUrl = this.activeUrlByProduct.get(productId);

    // Token sequencial impede imagem errada após trocas rápidas de cor (Seção 13.3)
    const nextSeq = (this.requestSeqByProduct.get(productId) || 0) + 1;
    this.requestSeqByProduct.set(productId, nextSeq);

    const texture = await this.assetLoader.loadProductTexture(targetUrl, {
      anisotropy: this.currentAnisotropy,
      label: `${product.name} (${effectiveColorId})`,
    });

    if (this.requestSeqByProduct.get(productId) !== nextSeq) {
      return;
    }

    this.activeUrlByProduct.set(productId, targetUrl);
    this.bindTexture(product, texture);

    if (previousUrl && previousUrl !== targetUrl) {
      const activeSet = new Set();
      for (const mesh of this.photoMeshesByProduct.values()) {
        if (mesh.material?.map) activeSet.add(mesh.material.map);
      }
      this.assetLoader.evictTexture(previousUrl, activeSet);
    }
  }

  applyQualityProfile(profile) {
    if (!profile) return;
    const prevProfileId = this.currentProfileId;
    this.currentProfileId = profile.id;
    this.currentAnisotropy = profile.anisotropy || 2;

    if (prevProfileId !== this.currentProfileId) {
      for (const product of PRODUCTS) {
        const colorId = this.activeColorByProduct.get(product.id);
        this.setProductColorVariant(product.id, colorId);
      }
    }
  }

  bindTexture(product, texture) {
    const mesh = this.photoMeshesByProduct.get(product.id);
    if (!mesh || !texture) return;

    const imageEl = texture.image;
    if (imageEl && imageEl.width > 0 && imageEl.height > 0) {
      const naturalAspect = imageEl.width / imageEl.height;
      const { width, height } = this.computeContainedDimensions(naturalAspect);
      mesh.geometry.dispose();
      mesh.geometry = new THREE.PlaneGeometry(width, height);
    }

    mesh.material.map = texture;
    mesh.material.needsUpdate = true;
  }

  getStationAnchor(stationIndex) {
    return this.stationAnchors.get(stationIndex) || this.stationAnchors.get(0);
  }
}
