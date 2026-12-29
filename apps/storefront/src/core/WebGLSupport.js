// Teste leve de suporte a WebGL: não depende do Three.js, para a loja decidir sem baixar o pacote 3D.
export function isWebGLAvailable() {
  try {
    const testCanvas = document.createElement('canvas');
    return Boolean(
      window.WebGLRenderingContext &&
        (testCanvas.getContext('webgl2') || testCanvas.getContext('webgl'))
    );
  } catch {
    return false;
  }
}
