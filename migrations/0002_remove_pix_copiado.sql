-- ============================================================
-- MIGRAÇÃO 0002 — Remove o estado "Pix informado" (azul)
-- Agora existem só 3 status: disponivel | reservado | pago.
-- O "reservado" já cobre o papel de "copiou o Pix e aguarda confirmação".
-- Rodar UMA vez no banco existente (local e remoto). Preserva os dados.
--
--  wrangler d1 execute rifa-minnie --local  --file=./migrations/0002_remove_pix_copiado.sql
--  wrangler d1 execute rifa-minnie --remote --file=./migrations/0002_remove_pix_copiado.sql
--
-- Observação: as colunas pix_copiado_at continuam existindo no banco, porém
-- deixam de ser usadas pelo código. Não é necessário removê-las (o SQLite/D1
-- não precisa delas de volta e removê-las seria arriscado).
-- ============================================================

-- Converte qualquer número que ainda esteja em 'pix_copiado' de volta para
-- 'reservado' (amarelo). Isso mantém a grade e os contadores corretos.
UPDATE numeros SET status = 'reservado' WHERE status = 'pix_copiado';
