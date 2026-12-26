"use strict";

/**
 * Trabalhador (Web Worker) do otimizador: uma cópia deste arquivo por núcleo.
 * Lê o arquivo de equipamentos e procura builds sem travar a tela, tudo no
 * aparelho de quem usa a página.
 *
 * Da página:  importar {arquivo}  ·  exemplo {heroi}  ·  buscar {id, problema, k, eu, n, ms}
 *             corte {id, v}  ·  pausar {id}  ·  continuar {id, ms}  ·  parar
 * Para ela:   importado {itens, herois}  ·  falha {onde}
 *             corte {id, v}  ·  parte {id, s, c, testadas, aprovadas, vistas, fim, pausa}
 */
// a versão que veio no endereço deste arquivo vale para os que ele carrega
importScripts("otimizador-motor.js" + self.location.search);

const M = self.MotorOtim;
const VOLTA_MS = 25;        // entre uma volta e outra o trabalhador ouve a página
const ENVIO_MS = 500;
const LARGADA_MS = 350;
const FATIAS = 6;           // por trabalhador: divide melhor a árvore entre eles
const PEQUENA = 3e6;        // abaixo disto, e sem gemas, a varredura termina antes da largada

let busca = null;
const canal = new MessageChannel();
canal.port1.onmessage = () => volta();
const seguir = () => canal.port2.postMessage(0);

function iniciar(m) {
  const P = M.preparar(m.problema);
  const total = P.resto[0];
  const fatias = [];
  for (let f = m.eu; f < m.n * FATIAS; f += m.n) fatias.push({ inicio: f, estado: M.novoEstado(P) });
  busca = {
    id: m.id, P, topo: M.novoTopo(m.k), caderno: M.novoCaderno(m.k), fatias, passo: m.n * FATIAS, vez: 0, volta: 0,
    largada: total > PEQUENA || P.gemas ? M.novaLargada(P, m.eu) : null, usado: 0, resta: m.ms,
    enviado: 0, corteEnviado: -Infinity, parada: false,
  };
  seguir();
}

function volta() {
  const b = busca;
  if (!b || b.parada) return;
  const t0 = performance.now();
  // Começa só com a largada; depois ela fica com uma volta em cada quatro, para
  // seguir melhorando a lista nas buscas que a varredura não consegue terminar.
  if (b.largada && (b.usado < LARGADA_MS || ++b.volta % 4 === 0)) {
    M.rodarLargada(b.P, b.largada, t0 + VOLTA_MS, b.caderno.guarda);
    if (b.P.gemas) b.caderno.refazer(b.P, performance.now() + VOLTA_MS / 2);
    b.caderno.enxugar();
    if (b.caderno.corte > b.topo.corte) b.topo.corte = b.caderno.corte;
  } else {
    while (b.fatias.length && performance.now() - t0 < VOLTA_MS) {
      b.vez %= b.fatias.length;
      const f = b.fatias[b.vez];
      if (M.fatia(b.P, f.estado, b.topo, f.inicio, b.passo, 20000)) b.fatias.splice(b.vez, 1);
      else b.vez++;
    }
  }
  const t1 = performance.now();
  // Conta só o tempo trabalhado: aparelho que dormiu no meio não perde o prazo.
  b.usado += t1 - t0;
  b.resta -= t1 - t0;
  if (b.topo.corte > b.corteEnviado) {
    b.corteEnviado = b.topo.corte;
    postMessage({ t: "corte", id: b.id, v: b.topo.corte });
  }
  const fim = !b.fatias.length, pausa = !fim && b.resta <= 0;
  if (fim || pausa) b.parada = true;
  if (fim || pausa || (b.usado >= LARGADA_MS && t1 - b.enviado >= ENVIO_MS)) {
    b.enviado = t1;
    enviar(b, fim, pausa);
  }
  if (!b.parada) seguir();
}

function enviar(b, fim, pausa) {
  const h = b.topo, notas = [], posicoes = [];
  for (const [nota, pos] of b.caderno.lista()) { notas.push(nota); posicoes.push(...pos); }
  const s = new Float64Array(h.n + notas.length), c = new Int32Array(s.length * M.NIVEIS);
  s.set(h.s.subarray(0, h.n));
  s.set(notas, h.n);
  c.set(h.c.subarray(0, h.n * M.NIVEIS));
  c.set(posicoes, h.n * M.NIVEIS);
  postMessage({ t: "parte", id: b.id, s, c, fim, pausa, aprovadas: h.aprovadas, vistas: h.testadas + h.cortadas,
                testadas: h.testadas + (b.largada ? b.largada.testadas : 0) }, [s.buffer, c.buffer]);
}

function importar(arquivo) {
  try {
    if (!self.ArquivoOtim) importScripts("otimizador-arquivo.js" + self.location.search);
    // readAsText reconhece a marca do UTF-16; arquivo.text() lê tudo como UTF-8
    postMessage({ t: "importado", ...self.ArquivoOtim.converter(new FileReaderSync().readAsText(arquivo)) });
  } catch (erro) {
    postMessage({ t: "falha", onde: "importar", erro: String(erro?.message || erro) });
  }
}

function exemplo(heroi) {
  importScripts("otimizador-exemplo.js" + self.location.search);
  postMessage({ t: "importado", ...self.ExemploOtim.gerar(heroi) });
}

onmessage = ev => {
  const m = ev.data;
  if (m.t === "importar") { importar(m.arquivo); return; }
  if (m.t === "exemplo") { exemplo(m.heroi); return; }
  if (m.t === "buscar") { iniciar(m); return; }
  if (m.t === "parar") { busca = null; return; }
  if (!busca || m.id !== busca.id) return;
  if (m.t === "corte" && m.v > busca.topo.corte) busca.topo.corte = m.v;
  if (m.t === "pausar") busca.resta = 0;
  if (m.t === "continuar" && busca.parada && busca.fatias.length) {
    busca.resta = m.ms;
    busca.parada = false;
    seguir();
  }
};
