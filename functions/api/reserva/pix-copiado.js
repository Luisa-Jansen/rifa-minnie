/* POST /api/reserva/pix-copiado — o participante informa que copiou o Pix.
   Autenticado pela posse do WhatsApp + código da reserva.

   Efeito: os números ainda 'reservado' da participação passam a 'pix_copiado'
   (azul = pagamento em confirmação) e registra a data/hora. ISSO NÃO É
   PAGAMENTO CONFIRMADO — a confirmação continua sendo manual, feita pela
   administradora (rota protegida /api/admin/pagamento).

   Corpo: { telefone, codigo }
   Resposta: { ok:true, reserva:{...} } */
import { json, bad, readBody, buscarReservaPorCodigo, reservaDetalhe } from "../_shared.js";

export async function onRequestPost({ request, env }) {
  const b = await readBody(request);
  if (!b) return bad("Dados inválidos.");

  try {
    const p = await buscarReservaPorCodigo(env, b.telefone, b.codigo);
    if (!p) return bad("Reserva não encontrada. Confira o WhatsApp e o código informados.", 404);

    if (p.status === "cancelado") {
      return bad("Esta reserva foi cancelada. Fale com a administradora.", 409);
    }

    const agora = "datetime('now')";

    // Só mexe no que ainda está 'reservado'. Números já 'pago' permanecem pagos;
    // números já 'pix_copiado' continuam como estão (idempotente).
    if (p.status !== "pago") {
      await env.DB.batch([
        env.DB.prepare(
          `UPDATE participantes
              SET pix_copiado_at = COALESCE(pix_copiado_at, ${agora}), updated_at = ${agora}
            WHERE id = ?`
        ).bind(p.id),
        env.DB.prepare(
          `UPDATE numeros
              SET status = 'pix_copiado', pix_copiado_at = COALESCE(pix_copiado_at, ${agora})
            WHERE participante_id = ? AND status = 'reservado'`
        ).bind(p.id),
      ]);

      await env.DB.prepare(
        `INSERT INTO historico (usuario, acao, participante_atual, motivo)
         VALUES ('publico', 'pix_copiado', ?, 'Participante informou que copiou o Pix (aguardando confirmação)')`
      ).bind(p.nome).run();
    }

    // Recarrega o participante (pix_copiado_at atualizado) e devolve o detalhe.
    const atual = await env.DB.prepare("SELECT * FROM participantes WHERE id=?").bind(p.id).first();
    const reserva = await reservaDetalhe(env, atual);
    return json({ ok: true, reserva });
  } catch (e) {
    return bad("Falha ao registrar a cópia do Pix: " + e, 500);
  }
}
