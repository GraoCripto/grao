// Selo "⛏ Minerar GRAO" para colocar em qualquer site:
//   <script src="https://graocripto.com.br/selo.js" async></script>
// Opcional: data-posicao="esquerda" para ficar no canto esquerdo.
//
// Desde a fase 3 da auditoria (M4), o selo é só uma moldura: a mineração e a chave da identidade
// temporária rodam numa página do próprio Grão (/selo-quadro) dentro de um iframe. Assim a chave fica
// na origem do Grão, e nenhum script do site hospedeiro (anúncio, analytics) consegue lê-la.
// Nunca minera sem o clique da pessoa. Para quando ela desliga, esconde a aba ou fecha a página.
(function () {
  const script = document.currentScript;
  if (!script || window.__graoSelo) return;
  window.__graoSelo = true;
  const BASE = new URL(script.src).origin;
  const esquerda = script.dataset.posicao === 'esquerda';
  const quadro = document.createElement('iframe');
  quadro.src = `${BASE}/selo-quadro?posicao=${esquerda ? 'esquerda' : 'direita'}&fora=${window.innerWidth}`;
  quadro.title = 'Minerar GRAO';
  quadro.setAttribute('allowtransparency', 'true');
  quadro.style.cssText = `position:fixed;bottom:8px;${esquerda ? 'left' : 'right'}:8px;width:200px;height:60px;border:0;background:transparent;color-scheme:normal;z-index:2147483000`;
  window.addEventListener('message', (ev) => {
    if (ev.origin !== BASE || ev.source !== quadro.contentWindow || !ev.data || ev.data.tipo !== 'grao-selo-tamanho') return;
    const l = Math.min(Math.max(Number(ev.data.largura) || 200, 60), window.innerWidth - 16);
    const a = Math.min(Math.max(Number(ev.data.altura) || 60, 40), window.innerHeight - 16);
    quadro.style.width = l + 'px';
    quadro.style.height = a + 'px';
  });
  (document.body || document.documentElement).append(quadro);
})();
