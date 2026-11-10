-- ============================================================
-- MIGRAÇÃO 0001 — Reservas recuperáveis + estado "Pix copiado"
-- Rodar UMA vez no banco existente (local e remoto). Preserva os dados.
--
--  wrangler d1 execute rifa-minnie --local  --file=./migrations/0001_pix_reservas.sql
--  wrangler d1 execute rifa-minnie --remote --file=./migrations/0001_pix_reservas.sql
--
-- Observação: SQLite não tem "ADD COLUMN IF NOT EXISTS"; execute só uma vez.
-- Se precisar reexecutar, remova as linhas ALTER já aplicadas.
-- ============================================================

-- Código de acesso da reserva (segredo para o participante consultar depois).
ALTER TABLE participantes ADD COLUMN codigo TEXT;

-- Data/hora em que o participante informou ter copiado o Pix.
ALTER TABLE participantes ADD COLUMN pix_copiado_at TEXT;

-- Espelho no número (para auditoria por número).
ALTER TABLE numeros ADD COLUMN pix_copiado_at TEXT;

-- Gera um código para as reservas que já existiam (8 caracteres hex maiúsculos).
UPDATE participantes
   SET codigo = upper(substr(hex(randomblob(5)), 1, 8))
 WHERE codigo IS NULL OR codigo = '';

-- Índices para a consulta pública (por código e por telefone).
CREATE INDEX IF NOT EXISTS idx_part_codigo   ON participantes(codigo);
CREATE INDEX IF NOT EXISTS idx_part_telefone ON participantes(telefone);

-- Preenche dados do Pix padrão somente se ainda estiverem vazios
-- (não sobrescreve o que a administradora já tenha configurado).
UPDATE config SET valor = 'aadarpagoiania@gmail.com'
 WHERE chave = 'pix_chave' AND (valor IS NULL OR valor = '');
UPDATE config SET valor = 'AADARPA - Abrigo dos Animais Refugados'
 WHERE chave = 'pix_titular' AND (valor IS NULL OR valor = '');
