# calculos-pro

API de cálculos de uso geral em Cloudflare Workers, sem chave obrigatória.
Cobre construção (concreto, piso, tijolos, tinta), elétrica (consumo, lei de Ohm),
financeiro (porcentagem, regra de três), geometria (área, volume), frete,
combustível, preço e peso de materiais, com perfis de aço.

Base: `https://calculos-pro-api.lukbras847.workers.dev`

## Rotas

- `GET /health` — saúde e versão
- `GET /api/calculos` — índice das famílias de cálculo
- `GET /api/calculos/construcao/concreto`, `/piso`, `/tijolos`, `/tinta`
- `GET /api/calculos/eletrica/consumo`, `/ohm`
- `GET /api/calculos/financeiro/porcentagem`, `/regra-de-tres`
- `GET /api/calculos/geometria/area`, `/volume`
- `GET /api/calculos/frete`, `/combustivel`, `/conversao`, `/preco`
- `GET /api/calculos/materiais`, `/materiais/peso`, `/aco/perfis`, `/aco/peso`
- `GET /fontes` — fontes e licenças dos dados

## Uso

Leitura pública, sem chave. Escrita e exclusão respondem 405.
Antiabuso por limite de requisições por IP (300/60s no worker).

## Código

`worker.js` é o código vivo do worker `calculos-pro-api` (conta lukbras847),
gravado em 2026-12-28 a partir da versão publicada na Cloudflare.
