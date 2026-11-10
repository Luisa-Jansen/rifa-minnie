/* Helpers compartilhados das Functions da Rifa */

export const json = (data, status = 200, extraHeaders = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });

export const bad = (msg, status = 400) => json({ error: msg }, status);

export async function readBody(request) {
  try { return await request.json(); }
  catch { return null; }
}

export const str = (v, max = 500) => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s.length ? s.slice(0, max) : null;
};

export const int = (v, def = 0) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? n : def;
};

/* Normaliza e valida uma lista de números da rifa.
   Aceita array de números/strings; devolve inteiros 1..100 únicos e ordenados.
   Retorna null se algum valor for inválido/fora do intervalo. */
export function parseNumeros(input, total = 100) {
  if (!Array.isArray(input) || input.length === 0) return null;
  const set = new Set();
  for (const raw of input) {
    const n = parseInt(raw, 10);
    if (!Number.isFinite(n) || n < 1 || n > total) return null;
    set.add(n);
  }
  return [...set].sort((a, b) => a - b);
}

/* Formata um número como "01", "07", "100". */
export const pad2 = (n) => String(n).padStart(2, "0");

/* Mantém apenas os dígitos de um telefone, para comparar reservas
   independentemente da formatação ((00) 0 0000-0000, +55, etc.). */
export const normalizarTel = (v) => String(v ?? "").replace(/\D+/g, "");

/* Gera um código de reserva legível (sem caracteres ambíguos 0/O/1/I/L).
   É o "segredo" que permite ao participante reabrir a própria reserva. */
export function gerarCodigo(len = 8) {
  const alfabeto = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let s = "";
  for (let i = 0; i < len; i++) s += alfabeto[bytes[i] % alfabeto.length];
  return s;
}

/* Localiza uma reserva pela posse do código + telefone (ambos obrigatórios).
   O código é um segredo aleatório; o telefone é comparado só pelos dígitos.
   Retorna a linha do participante (inclui status 'cancelado') ou null. */
export async function buscarReservaPorCodigo(env, telefone, codigo) {
  const cod = str(codigo, 32);
  const tel = normalizarTel(telefone);
  if (!cod || !tel) return null;
  const p = await env.DB.prepare(
    "SELECT * FROM participantes WHERE codigo = ? COLLATE NOCASE LIMIT 1"
  ).bind(cod).first();
  if (!p) return null;
  if (normalizarTel(p.telefone) !== tel) return null;   // posse do número confirmada
  return p;
}

/* Monta o detalhe público de uma reserva (dados do próprio participante,
   já autenticado pela posse do código) + instruções de Pix da campanha.
   NÃO expõe dados de terceiros. */
export async function reservaDetalhe(env, participante) {
  const { results } = await env.DB.prepare(
    "SELECT numero, status FROM numeros WHERE participante_id=? ORDER BY numero"
  ).bind(participante.id).all();
  const cfg = await lerConfig(env);
  return {
    id: participante.id,
    nome: participante.nome,
    telefone: participante.telefone,
    codigo: participante.codigo,
    status: participante.status,                       // aguardando | pago | cancelado
    valor_total: participante.valor_total,
    created_at: participante.created_at,
    pix_copiado_at: participante.pix_copiado_at || null,
    paid_at: participante.paid_at || null,
    numeros: (results || []).map((r) => ({ numero: r.numero, status: r.status })),
    pix: {
      chave: cfg.pix_chave || "",
      titular: cfg.pix_titular || "",
      copiaecola: cfg.pix_copiaecola || "",
      qrcode: cfg.pix_qrcode || "",
    },
  };
}

/* Lê todas as configurações como objeto { chave: valor }. */
export async function lerConfig(env) {
  const { results } = await env.DB.prepare("SELECT chave, valor FROM config").all();
  const cfg = {};
  for (const r of results || []) cfg[r.chave] = r.valor;
  return cfg;
}

/* Valor unitário do número (lido da config, com fallback 20). */
export async function valorNumero(env) {
  const row = await env.DB.prepare("SELECT valor FROM config WHERE chave='valor_numero'").first();
  const v = row ? Number(row.valor) : 20;
  return Number.isFinite(v) && v > 0 ? v : 20;
}

/* Indicadores da campanha. Só contabiliza como arrecadado o que está PAGO. */
export async function computeStats(env) {
  const valor = await valorNumero(env);
  const row = await env.DB.prepare(
    `SELECT
       SUM(status='disponivel')  AS disponiveis,
       SUM(status='reservado')   AS reservados,
       SUM(status='pix_copiado') AS pix_copiado,
       SUM(status='pago')        AS pagos,
       COUNT(*)                  AS total
     FROM numeros`
  ).first();
  const p = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM participantes WHERE status<>'cancelado'"
  ).first();
  const disponiveis = Number(row?.disponiveis || 0);
  const reservados = Number(row?.reservados || 0);
  const pix_copiado = Number(row?.pix_copiado || 0);
  const pagos = Number(row?.pagos || 0);
  const total = Number(row?.total || 0);
  const pendentes = reservados + pix_copiado;   // tudo que ainda não foi confirmado
  return {
    total,
    disponiveis,
    reservados,
    pix_copiado,
    pagos,
    pendentes,
    participantes: Number(p?.n || 0),
    valor_numero: valor,
    arrecadado: pagos * valor,         // só pagamentos confirmados
    pendente: pendentes * valor,       // reservas/Pix informado (não contam como arrecadado)
  };
}

/* Atribui atomicamente um conjunto de números a um participante.
   Pré-condição: os números precisam estar 'disponivel'. Usa UPDATE condicional
   e confere a contagem de linhas alteradas; se não bater, compensa (libera o que
   tiver prendido e apaga o participante) e devolve um conflito — evitando que
   duas pessoas reservem o mesmo número simultaneamente.

   participante: { nome, telefone, origem, status('aguardando'|'pago'), valor_total }
   Retorna { ok:true, id } ou { ok:false, conflito:[...numeros ocupados] }. */
export async function atribuirNumeros(env, participante, numeros) {
  const { nome, telefone, origem = "admin", status = "aguardando", valor_total } = participante;
  const agora = "datetime('now')";

  // Confere disponibilidade atual (diagnóstico para mensagem de conflito).
  const ph = numeros.map(() => "?").join(",");
  const { results: atuais } = await env.DB.prepare(
    `SELECT numero, status FROM numeros WHERE numero IN (${ph})`
  ).bind(...numeros).all();
  const ocupados = (atuais || []).filter((r) => r.status !== "disponivel").map((r) => r.numero);
  if (ocupados.length) return { ok: false, conflito: ocupados };

  // Cria o participante (com código de acesso para consulta posterior).
  const codigo = gerarCodigo();
  const ins = await env.DB.prepare(
    `INSERT INTO participantes (nome, telefone, status, valor_total, origem, codigo, paid_at)
     VALUES (?,?,?,?,?,?, ${status === "pago" ? agora : "NULL"})`
  ).bind(nome, telefone, status, valor_total, origem, codigo).run();
  const pid = ins.meta.last_row_id;

  // Atribui os números SOMENTE se ainda estiverem disponíveis (trava anti-corrida).
  const numStatus = status === "pago" ? "pago" : "reservado";
  const upd = await env.DB.prepare(
    `UPDATE numeros
        SET status=?, participante_id=?, reserved_at=${agora},
            paid_at=${status === "pago" ? agora : "NULL"}
      WHERE numero IN (${ph}) AND status='disponivel'`
  ).bind(numStatus, pid, ...numeros).run();

  if ((upd.meta.changes || 0) !== numeros.length) {
    // Alguém pegou um número entre a checagem e o update: desfaz tudo.
    await env.DB.prepare(
      `UPDATE numeros SET status='disponivel', participante_id=NULL, reserved_at=NULL, paid_at=NULL
        WHERE participante_id=?`
    ).bind(pid).run();
    await env.DB.prepare("DELETE FROM participantes WHERE id=?").bind(pid).run();
    // Recalcula quais ficaram ocupados para informar o solicitante.
    const { results: novos } = await env.DB.prepare(
      `SELECT numero FROM numeros WHERE numero IN (${ph}) AND status<>'disponivel'`
    ).bind(...numeros).all();
    return { ok: false, conflito: (novos || []).map((r) => r.numero) };
  }

  return { ok: true, id: pid, codigo };
}
