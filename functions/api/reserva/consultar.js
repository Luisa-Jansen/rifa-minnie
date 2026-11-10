/* POST /api/reserva/consultar — consulta PÚBLICA de uma reserva.
   O participante prova a posse informando o WhatsApp + o código de reserva
   (gerado no momento da reserva). Sem os dois corretos, nada é revelado —
   assim terceiros não acessam dados de outras pessoas.

   Corpo: { telefone, codigo }
   Resposta: { ok:true, reserva:{...} } (nome, números com status, valor, Pix). */
import { json, bad, readBody, buscarReservaPorCodigo, reservaDetalhe } from "../_shared.js";

export async function onRequestPost({ request, env }) {
  const b = await readBody(request);
  if (!b) return bad("Dados inválidos.");

  try {
    const p = await buscarReservaPorCodigo(env, b.telefone, b.codigo);
    // Mensagem genérica de propósito: não indica qual campo está errado.
    if (!p) return bad("Reserva não encontrada. Confira o WhatsApp e o código informados.", 404);

    const reserva = await reservaDetalhe(env, p);
    return json({ ok: true, reserva });
  } catch (e) {
    return bad("Falha ao consultar a reserva: " + e, 500);
  }
}
