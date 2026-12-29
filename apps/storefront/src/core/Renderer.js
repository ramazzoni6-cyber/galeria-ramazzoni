import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export { isWebGLAvailable } from './WebGLSupport.js';

export class GalleryRenderer {
  constructor({ canvas, scene, camera, onContextLost, onContextRestored }) {
    this.canvas = canvas;
    this.scene = scene;
    this.camera = camera;
    this.onContextLost = onContextLost;
    this.onContextRestored = onContextRestored;

    this.width = window.innerWidth || 1280;
    this.height = window.innerHeight || 720;
    this.bloomEnabled = false;
    this.contextLost = false;

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });

    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.setSize(this.width, this.height, false);

    this.composer = null;
    this.bloomPass = null;
    this.setupPostProcessing();

    this.handleContextLost = (event) => {
      event.preventDefault();
      this.contextLost = true;
      if (typeof this.onContextLost === 'function') {
        this.onContextLost();
      }
    };

    this.handleContextRestored = () => {
      this.contextLost = false;
      this.renderer.shadowMap.needsUpdate = true;
      if (typeof this.onContextRestored === 'function') {
        this.onContextRestored();
      }
    };

    this.canvas.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', this.handleContextRestored, false);
  }

  setupPostProcessing() {
    this.composer = new EffectComposer(this.renderer);
    const renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(renderPass);

    // Threshold > 1.02 garante que o bloom ilumine apenas arcos/luminárias HDR sem lavar as fotos dos produtos
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(this.width, this.height),
      0.24,
      0.45,
      1.04
    );
    this.composer.addPass(this.bloomPass);

    const outputPass = new OutputPass();
    this.composer.addPass(outputPass);
  }

  setPixelRatio(dpr) {
    this.renderer.setPixelRatio(dpr);
    if (this.composer) {
      this.composer.setPixelRatio(dpr);
    }
  }

  resize(width, height) {
    if (width <= 0 || height <= 0) return;
    this.width = width;
    this.height = height;
    this.renderer.setSize(width, height, false);
    if (this.composer) {
      this.composer.setSize(width, height);
    }
    if (this.bloomPass) {
      this.bloomPass.resolution.set(width, height);
    }
  }

  applyQualityProfile(profile) {
    this.bloomEnabled = Boolean(profile.bloom);
    if (this.bloomPass) {
      this.bloomPass.strength = profile.bloomStrength || 0.22;
    }
    this.renderer.shadowMap.enabled = Boolean(profile.shadows);
    this.requestShadowUpdate();
  }

  requestShadowUpdate() {
    if (this.renderer.shadowMap.enabled) {
      this.renderer.shadowMap.needsUpdate = true;
    }
  }

  render() {
    if (this.contextLost) return;
    if (this.bloomEnabled && this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  dispose() {
    this.canvas.removeEventListener('webglcontextlost', this.handleContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.handleContextRestored);
    if (this.composer) {
      this.composer.dispose();
    }
    this.renderer.dispose();
  }
}
