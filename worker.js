// calculos-pro — API geral de calculos por formula fechada: materiais, geometria,
// construcao, financeiro generico, eletrica, combustivel, conversoes, preco e frete
// Sem banco, sem coleta externa, sem chave obrigatoria. Leitura publica;
// escrita e exclusao recusadas com 405. Todo resultado traz a conta aberta.
const VERSAO = "1.1.0";
const SERVICO = "calculos-pro";
const DENSIDADE_ACO_PADRAO = 7850; // kg/m3, valor usual do aco carbono

// Perfis W: o segundo numero da designacao e a massa nominal em kg/m
// (padrao das tabelas de perfis laminados/soldados). Valores nominais,
// nao medidos: confira a tolerancia com o fabricante antes de orcar.
const PERFIS_W = {
  "W150x13.0": 13.0, "W150x22.5": 22.5, "W150x37.1": 37.1,
  "W200x15.0": 15.0, "W200x19.3": 19.3, "W200x26.6": 26.6, "W200x36.1": 36.1, "W200x46.1": 46.1,
  "W250x17.9": 17.9, "W250x22.3": 22.3, "W250x25.3": 25.3, "W250x28.4": 28.4, "W250x32.7": 32.7, "W250x38.5": 38.5, "W250x44.8": 44.8,
  "W310x21.0": 21.0, "W310x23.8": 23.8, "W310x28.3": 28.3, "W310x32.7": 32.7, "W310x39.0": 39.0, "W310x44.5": 44.5, "W310x52.0": 52.0,
  "W360x32.9": 32.9, "W360x39.0": 39.0, "W360x44.0": 44.0, "W360x51.0": 51.0,
  "W410x38.8": 38.8, "W410x46.1": 46.1, "W410x53.0": 53.0,
  "W460x52.0": 52.0, "W460x60.0": 60.0, "W460x68.0": 68.0,
  "W530x66.0": 66.0, "W530x74.0": 74.0, "W530x82.0": 82.0
};

// ---- limitador interno, por isolate e por IP (contagem aproximada) ----
const LIM_MIN = 60, LIM_DIA = 1000;
const buckets = new Map();
function limitar(ip) {
  const agora = Date.now();
  let b = buckets.get(ip);
  if (!b) b = { inicioMin: agora, min: 0, inicioDia: agora, dia: 0 };
  if (agora - b.inicioMin > 60000) { b.inicioMin = agora; b.min = 0; }
  if (agora - b.inicioDia > 86400000) { b.inicioDia = agora; b.dia = 0; }
  b.min++; b.dia++;
  buckets.set(ip, b);
  if (buckets.size > 5000) buckets.clear();
  const restante = Math.max(0, Math.min(LIM_MIN - b.min, LIM_DIA - b.dia));
  const excedeu = b.min > LIM_MIN || b.dia > LIM_DIA;
  const retry = excedeu ? Math.max(1, Math.ceil((b.inicioMin + 60000 - agora) / 1000)) : 0;
  return { excedeu, restante, retry };
}

// ---- utilidades ----
const r3 = (n) => Math.round(n * 1000) / 1000;
const r2 = (n) => Math.round(n * 100) / 100;
function num(params, nome, opts = {}) {
  const bruto = params.get(nome);
  if (bruto === null || bruto === "") {
    if (opts.obrigatorio) return { erro: nome };
    return { valor: opts.padrao };
  }
  const v = Number(String(bruto).replace(",", "."));
  if (!Number.isFinite(v) || v < 0 || (opts.minExclusivo && v <= 0)) return { erro: nome };
  return { valor: v };
}
function json(corpo, status = 200, extra = {}) {
  const texto = JSON.stringify(corpo, null, 2);
  return new Response(texto, {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": String(new TextEncoder().encode(texto).length),
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, x-api-key, If-None-Match",
      ...extra
    }
  });
}
function erro400(parametro, mensagem) {
  return json({ ok: false, erro: "PARAMETRO_INVALIDO", parametro, mensagem }, 400);
}

// ---- calculo de peso de aco ----
function pesoAco(params) {
  const tipo = (params.get("tipo") || "").toLowerCase();
  const dens = num(params, "densidade_kg_m3", { padrao: DENSIDADE_ACO_PADRAO, minExclusivo: true });
  if (dens.erro) return erro400("densidade_kg_m3", "Densidade deve ser um numero positivo.");
  const qtd = num(params, "quantidade", { padrao: 1, minExclusivo: true });
  if (qtd.erro) return erro400("quantidade", "Quantidade deve ser um numero positivo.");
  const D = dens.valor;
  let areaMm2 = null, pesoMetro = null, pesoUn = null, formula = "", fatores = {}, passos = [];
  const porMetro = (aMm2) => aMm2 * 1e-6 * D; // kg/m: area (m2) x 1 m x densidade

  if (tipo === "chapa") {
    const e = num(params, "espessura_mm", { obrigatorio: true, minExclusivo: true });
    const l = num(params, "largura_mm", { obrigatorio: true, minExclusivo: true });
    const c = num(params, "comprimento_mm", { obrigatorio: true, minExclusivo: true });
    for (const [n, p] of [["espessura_mm", e], ["largura_mm", l], ["comprimento_mm", c]])
      if (p.erro) return erro400(n, "Parametro obrigatorio e positivo para tipo=chapa.");
    const vol = (e.valor / 1000) * (l.valor / 1000) * (c.valor / 1000);
    pesoUn = vol * D;
    formula = "peso = (espessura/1000) x (largura/1000) x (comprimento/1000) x densidade";
    fatores = { espessura_mm: e.valor, largura_mm: l.valor, comprimento_mm: c.valor, densidade_kg_m3: D, volume_m3: r3(vol * 1000) / 1000 };
    passos = [`volume = ${vol.toFixed(6)} m3`, `peso = ${vol.toFixed(6)} x ${D} = ${r3(pesoUn)} kg`];
    return respostaPeso(tipo, formula, fatores, passos, { peso_unitario_kg: r3(pesoUn), peso_por_m2_kg: r3((e.valor / 1000) * D) }, qtd.valor);
  }

  // tipos lineares: precisam de comprimento
  const comp = num(params, "comprimento_mm", { obrigatorio: true, minExclusivo: true });
  const precisaComp = ["barra-redonda", "barra-quadrada", "barra-retangular", "tubo", "cantoneira", "viga", "perfil-tabelado"];
  if (precisaComp.includes(tipo)) {
    if (comp.erro) return erro400("comprimento_mm", "Parametro obrigatorio e positivo para este tipo.");
  }

  if (tipo === "barra-redonda") {
    const d = num(params, "diametro_mm", { obrigatorio: true, minExclusivo: true });
    if (d.erro) return erro400("diametro_mm", "Parametro obrigatorio e positivo.");
    areaMm2 = Math.PI * Math.pow(d.valor / 2, 2);
    formula = "area = pi x (diametro/2)^2; peso_por_metro = area(m2) x densidade; peso = peso_por_metro x comprimento(m)";
    fatores = { diametro_mm: d.valor, area_secao_cm2: r2(areaMm2 / 100), densidade_kg_m3: D };
  } else if (tipo === "barra-quadrada") {
    const l = num(params, "lado_mm", { obrigatorio: true, minExclusivo: true });
    if (l.erro) return erro400("lado_mm", "Parametro obrigatorio e positivo.");
    areaMm2 = l.valor * l.valor;
    formula = "area = lado^2; peso_por_metro = area(m2) x densidade; peso = peso_por_metro x comprimento(m)";
    fatores = { lado_mm: l.valor, area_secao_cm2: r2(areaMm2 / 100), densidade_kg_m3: D };
  } else if (tipo === "barra-retangular") {
    const l = num(params, "largura_mm", { obrigatorio: true, minExclusivo: true });
    const a = num(params, "altura_mm", { obrigatorio: true, minExclusivo: true });
    if (l.erro) return erro400("largura_mm", "Parametro obrigatorio e positivo.");
    if (a.erro) return erro400("altura_mm", "Parametro obrigatorio e positivo.");
    areaMm2 = l.valor * a.valor;
    formula = "area = largura x altura; peso_por_metro = area(m2) x densidade; peso = peso_por_metro x comprimento(m)";
    fatores = { largura_mm: l.valor, altura_mm: a.valor, area_secao_cm2: r2(areaMm2 / 100), densidade_kg_m3: D };
  } else if (tipo === "tubo") {
    const de = num(params, "diametro_externo_mm", { obrigatorio: true, minExclusivo: true });
    if (de.erro) return erro400("diametro_externo_mm", "Parametro obrigatorio e positivo.");
    let di = num(params, "diametro_interno_mm", {});
    const par = num(params, "espessura_parede_mm", {});
    if (di.valor === undefined && par.valor !== undefined) di = { valor: de.valor - 2 * par.valor };
    if (di.valor === undefined || di.valor <= 0 || di.valor >= de.valor)
      return erro400("diametro_interno_mm", "Informe diametro_interno_mm ou espessura_parede_mm; o interno deve ser maior que zero e menor que o externo.");
    areaMm2 = (Math.PI / 4) * (de.valor * de.valor - di.valor * di.valor);
    formula = "area = (pi/4) x (D^2 - d^2); peso_por_metro = area(m2) x densidade; peso = peso_por_metro x comprimento(m)";
    fatores = { diametro_externo_mm: de.valor, diametro_interno_mm: r3(di.valor), area_secao_cm2: r2(areaMm2 / 100), densidade_kg_m3: D };
  } else if (tipo === "cantoneira") {
    const b = num(params, "largura_aba_mm", { obrigatorio: true, minExclusivo: true });
    const t = num(params, "espessura_mm", { obrigatorio: true, minExclusivo: true });
    if (b.erro) return erro400("largura_aba_mm", "Parametro obrigatorio e positivo.");
    if (t.erro) return erro400("espessura_mm", "Parametro obrigatorio e positivo.");
    if (t.valor >= b.valor) return erro400("espessura_mm", "Espessura deve ser menor que a largura da aba.");
    areaMm2 = t.valor * (2 * b.valor - t.valor);
    formula = "area = espessura x (2 x largura_aba - espessura), secao em L sem filetes; peso_por_metro = area(m2) x densidade";
    fatores = { largura_aba_mm: b.valor, espessura_mm: t.valor, area_secao_cm2: r2(areaMm2 / 100), densidade_kg_m3: D, observacao: "Modelo sem filetes; o peso real varia com o raio de canto do fabricante." };
  } else if (tipo === "viga") {
    const h = num(params, "altura_mm", { obrigatorio: true, minExclusivo: true });
    const bf = num(params, "largura_aba_mm", { obrigatorio: true, minExclusivo: true });
    const tw = num(params, "espessura_alma_mm", { obrigatorio: true, minExclusivo: true });
    const tf = num(params, "espessura_aba_mm", { obrigatorio: true, minExclusivo: true });
    for (const [n, p] of [["altura_mm", h], ["largura_aba_mm", bf], ["espessura_alma_mm", tw], ["espessura_aba_mm", tf]])
      if (p.erro) return erro400(n, "Parametro obrigatorio e positivo para tipo=viga (secao I ou U por dimensoes).");
    if (2 * tf.valor >= h.valor) return erro400("espessura_aba_mm", "Duas abas devem somar menos que a altura.");
    areaMm2 = 2 * bf.valor * tf.valor + (h.valor - 2 * tf.valor) * tw.valor;
    formula = "area = 2 x largura_aba x espessura_aba + (altura - 2 x espessura_aba) x espessura_alma, secao retangular composta sem filetes; peso_por_metro = area(m2) x densidade";
    fatores = { altura_mm: h.valor, largura_aba_mm: bf.valor, espessura_alma_mm: tw.valor, espessura_aba_mm: tf.valor, area_secao_cm2: r2(areaMm2 / 100), densidade_kg_m3: D, observacao: "Vale para viga I e perfil U por dimensoes, sem abas inclinadas nem filetes." };
  } else if (tipo === "perfil-tabelado") {
    const brutoDes = (params.get("designacao") || "").replace(/\s+/g, "").toUpperCase();
    const des = brutoDes.charAt(0) + brutoDes.slice(1).toLowerCase();
    let ppm = num(params, "peso_por_metro_kg_m", {});
    let origem = "parametro peso_por_metro_kg_m informado por quem chama";
    const chaveTabela = [des, des + ".0", des.replace(/\.0$/, "")].find(k => PERFIS_W[k] !== undefined);
    if (ppm.valor === undefined && chaveTabela) { ppm = { valor: PERFIS_W[chaveTabela] }; origem = "tabela embutida de perfis W (massa nominal da designacao)"; }
    if (ppm.valor === undefined || ppm.valor <= 0)
      return erro400("designacao", "Designacao fora da tabela embutida. Informe peso_por_metro_kg_m ou consulte /api/calculos/aco/perfis.");
    pesoMetro = ppm.valor;
    pesoUn = pesoMetro * (comp.valor / 1000);
    formula = "peso = peso_por_metro x comprimento(m)";
    fatores = { designacao: des || null, peso_por_metro_kg_m: pesoMetro, comprimento_mm: comp.valor, origem_peso_por_metro: origem };
    passos = [`peso = ${pesoMetro} x ${(comp.valor / 1000).toFixed(3)} = ${r3(pesoUn)} kg`];
    return respostaPeso(tipo, formula, fatores, passos, { peso_unitario_kg: r3(pesoUn), peso_por_metro_kg_m: r3(pesoMetro) }, qtd.valor);
  } else {
    return erro400("tipo", "Tipo nao suportado. Use chapa, barra-redonda, barra-quadrada, barra-retangular, tubo, cantoneira, viga ou perfil-tabelado.");
  }

  pesoMetro = porMetro(areaMm2);
  pesoUn = pesoMetro * (comp.valor / 1000);
  fatores.comprimento_mm = comp.valor;
  passos = [`area = ${r2(areaMm2)} mm2`, `peso_por_metro = ${r3(pesoMetro)} kg/m`, `peso = ${r3(pesoMetro)} x ${(comp.valor / 1000).toFixed(3)} = ${r3(pesoUn)} kg`];
  return respostaPeso(tipo, formula, fatores, passos, { peso_unitario_kg: r3(pesoUn), peso_por_metro_kg_m: r3(pesoMetro) }, qtd.valor);
}
function respostaPeso(tipo, formula, fatores, passos, resultado, quantidade) {
  const total = r3(resultado.peso_unitario_kg * quantidade);
  return json({
    ok: true, tipo, quantidade,
    ...resultado,
    peso_total_kg: total,
    calculo: { formula, fatores, passos },
    aviso: "Resultado de formula geometrica com a densidade informada (padrao 7850 kg/m3). Nao e peso medido em balanca; tolerancias de laminacao mudam o peso real."
  });
}

// ---- preco: margem e imposto sobre valor base ----
function preco(params) {
  let base = num(params, "custo", {});
  const peso = num(params, "peso_kg", {});
  const ppk = num(params, "preco_por_kg", {});
  let origemBase = "parametro custo";
  if (base.valor === undefined && peso.valor !== undefined && ppk.valor !== undefined) {
    base = { valor: peso.valor * ppk.valor };
    origemBase = "peso_kg x preco_por_kg";
  }
  if (base.valor === undefined) return erro400("custo", "Informe custo, ou peso_kg junto com preco_por_kg.");
  const margem = num(params, "margem_pct", { padrao: 0 });
  const imposto = num(params, "imposto_pct", { padrao: 0 });
  const qtd = num(params, "quantidade", { padrao: 1, minExclusivo: true });
  const frete = num(params, "frete", { padrao: 0 });
  for (const [n, p] of [["margem_pct", margem], ["imposto_pct", imposto], ["quantidade", qtd], ["frete", frete]])
    if (p.erro) return erro400(n, "Parametro deve ser um numero valido.");
  const comMargem = base.valor * (1 + margem.valor / 100);
  const comImposto = comMargem * (1 + imposto.valor / 100);
  const total = comImposto * qtd.valor + frete.valor;
  return json({
    ok: true,
    base: { valor: r2(base.valor), origem: origemBase },
    preco_unitario: r2(comImposto),
    quantidade: qtd.valor,
    frete: r2(frete.valor),
    preco_final: r2(total),
    calculo: {
      ordem: "margem sobre a base, imposto sobre o valor com margem, total = unitario x quantidade + frete",
      fatores: { margem_pct: margem.valor, imposto_pct: imposto.valor },
      passos: [
        `base = ${r2(base.valor)}`,
        `com margem de ${margem.valor}% = ${r2(comMargem)}`,
        `com imposto de ${imposto.valor}% = ${r2(comImposto)}`,
        `final = ${r2(comImposto)} x ${qtd.valor} + frete ${r2(frete.valor)} = ${r2(total)}`
      ]
    },
    aviso: "Margem e imposto sao os percentuais informados por quem chama, aplicados na ordem declarada. A API nao sabe a aliquota do seu produto nem a sua margem: quem informa e quem responde por eles."
  });
}

// ---- frete: so formula com parametros de quem chama ----
function frete(params) {
  const peso = num(params, "peso_kg", { obrigatorio: true, minExclusivo: true });
  const dist = num(params, "distancia_km", { obrigatorio: true, minExclusivo: true });
  const taxa = num(params, "valor_por_kg_km", { obrigatorio: true, minExclusivo: true });
  for (const [n, p] of [["peso_kg", peso], ["distancia_km", dist], ["valor_por_kg_km", taxa]])
    if (p.erro) return erro400(n, "Parametro obrigatorio e positivo para o calculo de frete.");
  const minimo = num(params, "valor_minimo", { padrao: 0 });
  const adicional = num(params, "adicional_fixo", { padrao: 0 });
  const bruto = peso.valor * dist.valor * taxa.valor;
  const comMinimo = Math.max(bruto, minimo.valor);
  const total = comMinimo + adicional.valor;
  return json({
    ok: true,
    frete_total: r2(total),
    calculo: {
      formula: "frete = peso_kg x distancia_km x valor_por_kg_km, com piso no valor_minimo e soma do adicional_fixo",
      fatores: { peso_kg: peso.valor, distancia_km: dist.valor, valor_por_kg_km: taxa.valor, valor_minimo: minimo.valor, adicional_fixo: adicional.valor },
      passos: [
        `bruto = ${peso.valor} x ${dist.valor} x ${taxa.valor} = ${r2(bruto)}`,
        `com minimo = ${r2(comMinimo)}`,
        `total = ${r2(comMinimo)} + ${r2(adicional.valor)} = ${r2(total)}`
      ]
    },
    aviso: "A API nao tem tabela de transportadora nem preco de frete de mercado. O valor por kg/km e os demais fatores sao de quem chama; a API so faz a conta."
  });
}


// ================= MODULOS DA EXPANSAO (v1.1.0) =================
// Densidades usuais de tabela (kg/m3), valores nominais de referencia.
// Madeira varia muito por especie e umidade: o valor e nominal e a
// resposta declara isso; quem chama pode trocar por densidade_kg_m3.
const MATERIAIS = {
  "aco": 7850, "inox": 7900, "aluminio": 2700, "cobre": 8960,
  "latao": 8500, "vidro": 2500, "madeira": 600
};

// ---- materiais: mesmo motor geometrico do aco, densidade por material ----
function pesoMaterial(params) {
  const material = (params.get("material") || "").toLowerCase();
  if (!MATERIAIS[material] && !params.get("densidade_kg_m3"))
    return erro400("material", "Material fora da tabela. Use aco, inox, aluminio, cobre, latao, vidro ou madeira, ou informe densidade_kg_m3. Consulte /api/calculos/materiais.");
  const dens = num(params, "densidade_kg_m3", { padrao: MATERIAIS[material], minExclusivo: true });
  if (dens.erro) return erro400("densidade_kg_m3", "Densidade deve ser um numero positivo.");
  const qtd = num(params, "quantidade", { padrao: 1, minExclusivo: true });
  if (qtd.erro) return erro400("quantidade", "Quantidade deve ser um numero positivo.");
  const D = dens.valor;
  const forma = (params.get("forma") || "").toLowerCase();
  let vol = null, formula = "", fatores = {};
  if (forma === "chapa" || forma === "placa") {
    const e = num(params, "espessura_mm", { obrigatorio: true, minExclusivo: true });
    const l = num(params, "largura_mm", { obrigatorio: true, minExclusivo: true });
    const c = num(params, "comprimento_mm", { obrigatorio: true, minExclusivo: true });
    for (const [n, x] of [["espessura_mm", e], ["largura_mm", l], ["comprimento_mm", c]])
      if (x.erro) return erro400(n, "Parametro obrigatorio e positivo para forma=chapa.");
    vol = (e.valor / 1000) * (l.valor / 1000) * (c.valor / 1000);
    formula = "volume = (espessura/1000) x (largura/1000) x (comprimento/1000); peso = volume x densidade";
    fatores = { espessura_mm: e.valor, largura_mm: l.valor, comprimento_mm: c.valor };
  } else if (["barra-redonda", "barra-quadrada", "barra-retangular", "tubo"].includes(forma)) {
    const comp = num(params, "comprimento_mm", { obrigatorio: true, minExclusivo: true });
    if (comp.erro) return erro400("comprimento_mm", "Parametro obrigatorio e positivo para esta forma.");
    let areaMm2 = null;
    if (forma === "barra-redonda") {
      const d = num(params, "diametro_mm", { obrigatorio: true, minExclusivo: true });
      if (d.erro) return erro400("diametro_mm", "Parametro obrigatorio e positivo.");
      areaMm2 = Math.PI * Math.pow(d.valor / 2, 2);
      fatores = { diametro_mm: d.valor };
      formula = "area = pi x (diametro/2)^2; volume = area(m2) x comprimento(m); peso = volume x densidade";
    } else if (forma === "barra-quadrada") {
      const l = num(params, "lado_mm", { obrigatorio: true, minExclusivo: true });
      if (l.erro) return erro400("lado_mm", "Parametro obrigatorio e positivo.");
      areaMm2 = l.valor * l.valor;
      fatores = { lado_mm: l.valor };
      formula = "area = lado^2; volume = area(m2) x comprimento(m); peso = volume x densidade";
    } else if (forma === "barra-retangular") {
      const l = num(params, "largura_mm", { obrigatorio: true, minExclusivo: true });
      const a = num(params, "altura_mm", { obrigatorio: true, minExclusivo: true });
      if (l.erro) return erro400("largura_mm", "Parametro obrigatorio e positivo.");
      if (a.erro) return erro400("altura_mm", "Parametro obrigatorio e positivo.");
      areaMm2 = l.valor * a.valor;
      fatores = { largura_mm: l.valor, altura_mm: a.valor };
      formula = "area = largura x altura; volume = area(m2) x comprimento(m); peso = volume x densidade";
    } else {
      const de = num(params, "diametro_externo_mm", { obrigatorio: true, minExclusivo: true });
      if (de.erro) return erro400("diametro_externo_mm", "Parametro obrigatorio e positivo.");
      let di = num(params, "diametro_interno_mm", {});
      const par = num(params, "espessura_parede_mm", {});
      if (di.valor === undefined && par.valor !== undefined) di = { valor: de.valor - 2 * par.valor };
      if (di.valor === undefined || di.valor <= 0 || di.valor >= de.valor)
        return erro400("diametro_interno_mm", "Informe diametro_interno_mm ou espessura_parede_mm; o interno deve ser maior que zero e menor que o externo.");
      areaMm2 = (Math.PI / 4) * (de.valor * de.valor - di.valor * di.valor);
      fatores = { diametro_externo_mm: de.valor, diametro_interno_mm: r3(di.valor) };
      formula = "area = (pi/4) x (D^2 - d^2); volume = area(m2) x comprimento(m); peso = volume x densidade";
    }
    fatores.area_secao_cm2 = r2(areaMm2 / 100);
    fatores.comprimento_mm = comp.valor;
    vol = areaMm2 * 1e-6 * (comp.valor / 1000);
  } else {
    return erro400("forma", "Forma nao suportada. Use chapa, barra-redonda, barra-quadrada, barra-retangular ou tubo. Cantoneira, viga e perfil tabelado sao do modulo /api/calculos/aco/peso.");
  }
  const pesoUn = vol * D;
  fatores.densidade_kg_m3 = D;
  fatores.volume_m3 = Math.round(vol * 1e6) / 1e6;
  return json({
    ok: true, material: material || "densidade informada", forma,
    peso_unitario_kg: r3(pesoUn), quantidade: qtd.valor, peso_total_kg: r3(pesoUn * qtd.valor),
    calculo: { formula, fatores, passos: [`volume = ${vol.toFixed(6)} m3`, `peso = ${vol.toFixed(6)} x ${D} = ${r3(pesoUn)} kg`] },
    aviso: material === "madeira"
      ? "Densidade da madeira e valor nominal (600 kg/m3): varia por especie e umidade. Informe densidade_kg_m3 para o seu caso."
      : "Densidade usual de tabela para o material. Nao e peso de balanca; tolerancias de fabricacao mudam o peso real."
  });
}

// ---- geometria: areas ----
function geoArea(params) {
  const forma = (params.get("forma") || "").toLowerCase();
  let area = null, formula = "", fatores = {};
  const req = (n) => num(params, n, { obrigatorio: true, minExclusivo: true });
  if (forma === "retangulo") {
    const b = req("base_m"), h = req("altura_m");
    if (b.erro) return erro400("base_m", "Obrigatorio e positivo.");
    if (h.erro) return erro400("altura_m", "Obrigatorio e positivo.");
    area = b.valor * h.valor; formula = "area = base x altura"; fatores = { base_m: b.valor, altura_m: h.valor };
  } else if (forma === "quadrado") {
    const l = req("lado_m");
    if (l.erro) return erro400("lado_m", "Obrigatorio e positivo.");
    area = l.valor * l.valor; formula = "area = lado^2"; fatores = { lado_m: l.valor };
  } else if (forma === "circulo") {
    const r = req("raio_m");
    if (r.erro) return erro400("raio_m", "Obrigatorio e positivo.");
    area = Math.PI * r.valor * r.valor; formula = "area = pi x raio^2"; fatores = { raio_m: r.valor };
  } else if (forma === "triangulo") {
    const b = req("base_m"), h = req("altura_m");
    if (b.erro) return erro400("base_m", "Obrigatorio e positivo.");
    if (h.erro) return erro400("altura_m", "Obrigatorio e positivo.");
    area = b.valor * h.valor / 2; formula = "area = base x altura / 2"; fatores = { base_m: b.valor, altura_m: h.valor };
  } else if (forma === "trapezio") {
    const B = req("base_maior_m"), b = req("base_menor_m"), h = req("altura_m");
    if (B.erro) return erro400("base_maior_m", "Obrigatorio e positivo.");
    if (b.erro) return erro400("base_menor_m", "Obrigatorio e positivo.");
    if (h.erro) return erro400("altura_m", "Obrigatorio e positivo.");
    area = (B.valor + b.valor) * h.valor / 2; formula = "area = (base_maior + base_menor) x altura / 2"; fatores = { base_maior_m: B.valor, base_menor_m: b.valor, altura_m: h.valor };
  } else {
    return erro400("forma", "Forma nao suportada. Use retangulo, quadrado, circulo, triangulo ou trapezio.");
  }
  return json({ ok: true, forma, area_m2: Math.round(area * 10000) / 10000, calculo: { formula, fatores, passos: [`area = ${Math.round(area * 10000) / 10000} m2`] } });
}

// ---- geometria: volumes ----
function geoVolume(params) {
  const forma = (params.get("forma") || "").toLowerCase();
  let vol = null, formula = "", fatores = {}, extra = {};
  const req = (n) => num(params, n, { obrigatorio: true, minExclusivo: true });
  if (forma === "caixa") {
    const c = req("comprimento_m"), l = req("largura_m"), a = req("altura_m");
    for (const [n, x] of [["comprimento_m", c], ["largura_m", l], ["altura_m", a]]) if (x.erro) return erro400(n, "Obrigatorio e positivo.");
    vol = c.valor * l.valor * a.valor; formula = "volume = comprimento x largura x altura";
    fatores = { comprimento_m: c.valor, largura_m: l.valor, altura_m: a.valor };
  } else if (forma === "cilindro") {
    const r = req("raio_m"), a = req("altura_m");
    if (r.erro) return erro400("raio_m", "Obrigatorio e positivo.");
    if (a.erro) return erro400("altura_m", "Obrigatorio e positivo.");
    vol = Math.PI * r.valor * r.valor * a.valor; formula = "volume = pi x raio^2 x altura";
    fatores = { raio_m: r.valor, altura_m: a.valor };
  } else if (forma === "esfera") {
    const r = req("raio_m");
    if (r.erro) return erro400("raio_m", "Obrigatorio e positivo.");
    vol = (4 / 3) * Math.PI * Math.pow(r.valor, 3); formula = "volume = (4/3) x pi x raio^3";
    fatores = { raio_m: r.valor };
  } else if (forma === "cone") {
    const r = req("raio_m"), a = req("altura_m");
    if (r.erro) return erro400("raio_m", "Obrigatorio e positivo.");
    if (a.erro) return erro400("altura_m", "Obrigatorio e positivo.");
    vol = Math.PI * r.valor * r.valor * a.valor / 3; formula = "volume = pi x raio^2 x altura / 3";
    fatores = { raio_m: r.valor, altura_m: a.valor };
  } else if (forma === "tanque-deitado") {
    const r = req("raio_m"), c = req("comprimento_m");
    if (r.erro) return erro400("raio_m", "Obrigatorio e positivo.");
    if (c.erro) return erro400("comprimento_m", "Obrigatorio e positivo.");
    const h = num(params, "nivel_m", { obrigatorio: true });
    if (h.erro || h.valor < 0 || h.valor > 2 * r.valor)
      return erro400("nivel_m", "Nivel do liquido: obrigatorio, de 0 ate o diametro (2 x raio).");
    const seg = Math.pow(r.valor, 2) * Math.acos((r.valor - h.valor) / r.valor)
      - (r.valor - h.valor) * Math.sqrt(2 * r.valor * h.valor - h.valor * h.valor);
    vol = seg * c.valor;
    formula = "area do segmento = r^2 x acos((r - nivel)/r) - (r - nivel) x raiz(2 x r x nivel - nivel^2); volume = area do segmento x comprimento";
    fatores = { raio_m: r.valor, comprimento_m: c.valor, nivel_m: h.valor };
    const total = Math.PI * r.valor * r.valor * c.valor;
    extra = { volume_total_m3: Math.round(total * 10000) / 10000, percentual_cheio: Math.round(vol / total * 10000) / 100 };
  } else {
    return erro400("forma", "Forma nao suportada. Use caixa, cilindro, esfera, cone ou tanque-deitado.");
  }
  return json({ ok: true, forma, volume_m3: Math.round(vol * 10000) / 10000, volume_litros: Math.round(vol * 100000) / 100, ...extra,
    calculo: { formula, fatores, passos: [`volume = ${Math.round(vol * 10000) / 10000} m3 = ${Math.round(vol * 100000) / 100} litros`] } });
}

// ---- construcao (estimativas por parametro, sem tabela de fabricante) ----
function areaParede(params) {
  const c = num(params, "comprimento_m", { obrigatorio: true, minExclusivo: true });
  const a = num(params, "altura_m", { obrigatorio: true, minExclusivo: true });
  if (c.erro) return { erro: "comprimento_m" };
  if (a.erro) return { erro: "altura_m" };
  const ab = num(params, "area_aberturas_m2", { padrao: 0 });
  const bruta = c.valor * a.valor;
  const util = bruta - (ab.valor || 0);
  if (util <= 0) return { erro: "area_aberturas_m2" };
  return { bruta, util, aberturas: ab.valor || 0, comprimento: c.valor, altura: a.valor };
}
function construcao(params, tipo) {
  if (tipo === "concreto") {
    let vol = num(params, "volume_m3", {});
    let origem = "volume_m3 informado";
    if (vol.valor === undefined) {
      const c = num(params, "comprimento_m", { obrigatorio: true, minExclusivo: true });
      const l = num(params, "largura_m", { obrigatorio: true, minExclusivo: true });
      const e = num(params, "espessura_m", { obrigatorio: true, minExclusivo: true });
      for (const [n, x] of [["comprimento_m", c], ["largura_m", l], ["espessura_m", e]])
        if (x.erro) return erro400(n, "Informe volume_m3 ou comprimento_m, largura_m e espessura_m positivos.");
      vol = { valor: c.valor * l.valor * e.valor };
      origem = "comprimento x largura x espessura";
    }
    const perda = num(params, "perda_pct", { padrao: 0 });
    const comPerda = vol.valor * (1 + (perda.valor || 0) / 100);
    const resp = { ok: true, tipo, volume_m3: Math.round(vol.valor * 1000) / 1000, volume_com_perda_m3: Math.round(comPerda * 1000) / 1000,
      calculo: { formula: "volume = comprimento x largura x espessura; volume com perda = volume x (1 + perda_pct/100)", fatores: { origem, perda_pct: perda.valor || 0 },
        passos: [`volume = ${Math.round(vol.valor * 1000) / 1000} m3`, `com perda = ${Math.round(comPerda * 1000) / 1000} m3`] },
      aviso: "So o volume geometrico. Traco, consumo de cimento e agregados dependem do projeto; nao ha tabela de traco nesta API." };
    const consumo = num(params, "consumo_cimento_kg_m3", {});
    if (consumo.valor !== undefined) {
      const sacos = comPerda * consumo.valor / 50;
      resp.sacos_cimento_50kg = Math.ceil(sacos);
      resp.calculo.fatores.consumo_cimento_kg_m3 = consumo.valor;
      resp.calculo.passos.push(`sacos de 50 kg = volume com perda x ${consumo.valor} kg/m3 / 50 = ${Math.round(sacos * 100) / 100}, arredondado para cima: ${Math.ceil(sacos)}`);
      resp.aviso = "Volume geometrico; sacos calculados com o consumo por m3 informado por quem chama (o traco e do projeto, nao desta API).";
    }
    return json(resp);
  }
  if (tipo === "tijolos") {
    const p = areaParede(params);
    if (p.erro) return erro400(p.erro, "Confira comprimento_m, altura_m e area_aberturas_m2 (a area util tem que ser positiva).");
    const cb = num(params, "comprimento_bloco_m", { obrigatorio: true, minExclusivo: true });
    const ab2 = num(params, "altura_bloco_m", { obrigatorio: true, minExclusivo: true });
    if (cb.erro) return erro400("comprimento_bloco_m", "Obrigatorio e positivo (tijolo ou bloco, com a junta fora).");
    if (ab2.erro) return erro400("altura_bloco_m", "Obrigatorio e positivo.");
    const junta = num(params, "junta_m", { padrao: 0.01 });
    const perda = num(params, "perda_pct", { padrao: 0 });
    const areaBloco = (cb.valor + (junta.valor || 0)) * (ab2.valor + (junta.valor || 0));
    const qtd = p.util / areaBloco;
    const qtdPerda = qtd * (1 + (perda.valor || 0) / 100);
    return json({ ok: true, tipo, area_parede_m2: Math.round(p.util * 100) / 100, quantidade: Math.ceil(qtdPerda),
      calculo: { formula: "area util = comprimento x altura - aberturas; area por bloco = (comprimento + junta) x (altura + junta); quantidade = area util / area por bloco, com perda, arredondada para cima",
        fatores: { comprimento_m: p.comprimento, altura_m: p.altura, area_aberturas_m2: p.aberturas, comprimento_bloco_m: cb.valor, altura_bloco_m: ab2.valor, junta_m: junta.valor || 0, perda_pct: perda.valor || 0 },
        passos: [`area util = ${Math.round(p.util * 100) / 100} m2`, `por bloco = ${Math.round(areaBloco * 10000) / 10000} m2`, `quantidade = ${Math.round(qtdPerda * 100) / 100} -> ${Math.ceil(qtdPerda)}`] },
      aviso: "Estimativa geometrica com as medidas do bloco informadas. Nao considera meio-bloco de canto, vergas nem quebra alem da perda informada." });
  }
  if (tipo === "tinta") {
    const p = areaParede(params);
    if (p.erro) return erro400(p.erro, "Confira comprimento_m, altura_m e area_aberturas_m2 (a area util tem que ser positiva).");
    const demaos = num(params, "demaos", { padrao: 2, minExclusivo: true });
    const cob = num(params, "cobertura_m2_por_litro", { padrao: 10, minExclusivo: true });
    if (demaos.erro) return erro400("demaos", "Deve ser numero positivo.");
    if (cob.erro) return erro400("cobertura_m2_por_litro", "Deve ser numero positivo.");
    const litros = p.util * demaos.valor / cob.valor;
    return json({ ok: true, tipo, area_pintura_m2: Math.round(p.util * 100) / 100, litros: Math.round(litros * 100) / 100,
      calculo: { formula: "litros = area util x demaos / cobertura (m2 por litro, por demao)",
        fatores: { area_bruta_m2: Math.round(p.bruta * 100) / 100, area_aberturas_m2: p.aberturas, demaos: demaos.valor, cobertura_m2_por_litro: cob.valor },
        passos: [`area util = ${Math.round(p.util * 100) / 100} m2`, `litros = ${Math.round(p.util * 100) / 100} x ${demaos.valor} / ${cob.valor} = ${Math.round(litros * 100) / 100} L`] },
      aviso: "Estimativa: a cobertura padrao de 10 m2/L por demao e um parametro, nao dado de fabricante. Confira o rendimento na lata da tinta que for usar e ajuste cobertura_m2_por_litro." });
  }
  if (tipo === "piso") {
    const area = num(params, "area_m2", { obrigatorio: true, minExclusivo: true });
    if (area.erro) return erro400("area_m2", "Obrigatorio e positivo.");
    const cp = num(params, "comprimento_peca_m", { obrigatorio: true, minExclusivo: true });
    const lp = num(params, "largura_peca_m", { obrigatorio: true, minExclusivo: true });
    if (cp.erro) return erro400("comprimento_peca_m", "Obrigatorio e positivo.");
    if (lp.erro) return erro400("largura_peca_m", "Obrigatorio e positivo.");
    const perda = num(params, "perda_pct", { padrao: 10 });
    const areaPeca = cp.valor * lp.valor;
    const qtd = area.valor * (1 + (perda.valor || 0) / 100) / areaPeca;
    const resp = { ok: true, tipo, area_m2: area.valor, pecas: Math.ceil(qtd),
      calculo: { formula: "pecas = area x (1 + perda_pct/100) / (comprimento da peca x largura da peca), arredondado para cima",
        fatores: { comprimento_peca_m: cp.valor, largura_peca_m: lp.valor, perda_pct: perda.valor || 0, area_peca_m2: Math.round(areaPeca * 10000) / 10000 },
        passos: [`por peca = ${Math.round(areaPeca * 10000) / 10000} m2`, `pecas = ${Math.round(qtd * 100) / 100} -> ${Math.ceil(qtd)}`] },
      aviso: "Estimativa por area, com a perda informada (padrao 10%). Recortes em diagonal e ambientes fora de esquadro pedem perda maior." };
    const porCaixa = num(params, "pecas_por_caixa", {});
    if (porCaixa.valor !== undefined && porCaixa.valor > 0) {
      resp.caixas = Math.ceil(resp.pecas / porCaixa.valor);
      resp.calculo.passos.push(`caixas = ${resp.pecas} / ${porCaixa.valor} -> ${resp.caixas}`);
    }
    return json(resp);
  }
  return erro400("tipo", "Tipo nao suportado.");
}

// ---- financeiro generico que a financeiro-pro nao cobre ----
// Juros, desconto, margem e markup ja existem na financeiro-pro
// (/api/juros, /api/desconto, /api/margem): fora daqui para nao duplicar.
function finGenerico(params, tipo) {
  if (tipo === "porcentagem") {
    const op = (params.get("operacao") || "de").toLowerCase();
    if (op === "de") {
      const pct = num(params, "percentual", { obrigatorio: true });
      const valor = num(params, "valor", { obrigatorio: true });
      if (pct.erro) return erro400("percentual", "Obrigatorio.");
      if (valor.erro) return erro400("valor", "Obrigatorio.");
      const res = valor.valor * pct.valor / 100;
      return json({ ok: true, operacao: op, resultado: r2(res), calculo: { formula: "resultado = valor x percentual / 100", fatores: { percentual: pct.valor, valor: valor.valor }, passos: [`${valor.valor} x ${pct.valor} / 100 = ${r2(res)}`] } });
    }
    if (op === "parte") {
      const parte = num(params, "parte", { obrigatorio: true });
      const total = num(params, "total", { obrigatorio: true, minExclusivo: true });
      if (parte.erro) return erro400("parte", "Obrigatorio.");
      if (total.erro) return erro400("total", "Obrigatorio e positivo.");
      const res = parte.valor / total.valor * 100;
      return json({ ok: true, operacao: op, resultado_pct: r2(res), calculo: { formula: "percentual = parte / total x 100", fatores: { parte: parte.valor, total: total.valor }, passos: [`${parte.valor} / ${total.valor} x 100 = ${r2(res)}%`] } });
    }
    if (op === "variacao") {
      const de = num(params, "de", { obrigatorio: true });
      const para = num(params, "para", { obrigatorio: true });
      if (de.erro || de.valor === 0) return erro400("de", "Obrigatorio e diferente de zero.");
      if (para.erro) return erro400("para", "Obrigatorio.");
      const res = (para.valor - de.valor) / de.valor * 100;
      return json({ ok: true, operacao: op, variacao_pct: r2(res), calculo: { formula: "variacao = (para - de) / de x 100", fatores: { de: de.valor, para: para.valor }, passos: [`(${para.valor} - ${de.valor}) / ${de.valor} x 100 = ${r2(res)}%`] } });
    }
    return erro400("operacao", "Use de, parte ou variacao.");
  }
  if (tipo === "regra-de-tres") {
    const a = num(params, "a", { obrigatorio: true });
    const b = num(params, "b", { obrigatorio: true });
    const c = num(params, "c", { obrigatorio: true });
    if (a.erro || a.valor === 0) return erro400("a", "Obrigatorio e diferente de zero.");
    if (b.erro) return erro400("b", "Obrigatorio.");
    if (c.erro) return erro400("c", "Obrigatorio.");
    const modo = (params.get("modo") || "direta").toLowerCase();
    if (modo === "inversa") {
      const x = a.valor * b.valor / c.valor;
      if (c.valor === 0) return erro400("c", "No modo inversa, c deve ser diferente de zero.");
      return json({ ok: true, modo, x: Math.round(x * 10000) / 10000, calculo: { formula: "inversa: a esta para b assim como c esta para x, com x = a x b / c", fatores: { a: a.valor, b: b.valor, c: c.valor }, passos: [`x = ${a.valor} x ${b.valor} / ${c.valor} = ${Math.round(x * 10000) / 10000}`] } });
    }
    const x = b.valor * c.valor / a.valor;
    return json({ ok: true, modo: "direta", x: Math.round(x * 10000) / 10000, calculo: { formula: "direta: a esta para b assim como c esta para x, com x = b x c / a", fatores: { a: a.valor, b: b.valor, c: c.valor }, passos: [`x = ${b.valor} x ${c.valor} / ${a.valor} = ${Math.round(x * 10000) / 10000}`] } });
  }
  return erro400("tipo", "Tipo nao suportado.");
}

// ---- eletrica basica ----
function eletrica(params, tipo) {
  if (tipo === "consumo") {
    let kw = num(params, "potencia_kw", {});
    const w = num(params, "potencia_w", {});
    if (kw.valor === undefined && w.valor !== undefined) kw = { valor: w.valor / 1000 };
    if (kw.valor === undefined) return erro400("potencia_kw", "Informe potencia_kw ou potencia_w.");
    const horas = num(params, "horas_por_dia", { obrigatorio: true, minExclusivo: true });
    const dias = num(params, "dias", { padrao: 30, minExclusivo: true });
    if (horas.erro) return erro400("horas_por_dia", "Obrigatorio e positivo.");
    if (dias.erro) return erro400("dias", "Deve ser positivo.");
    const kwh = kw.valor * horas.valor * dias.valor;
    const resp = { ok: true, tipo, consumo_kwh: r2(kwh), calculo: { formula: "consumo (kWh) = potencia (kW) x horas por dia x dias", fatores: { potencia_kw: kw.valor, horas_por_dia: horas.valor, dias: dias.valor }, passos: [`${kw.valor} x ${horas.valor} x ${dias.valor} = ${r2(kwh)} kWh`] } };
    const tarifa = num(params, "tarifa_kwh", {});
    if (tarifa.valor !== undefined) {
      resp.custo = r2(kwh * tarifa.valor);
      resp.calculo.fatores.tarifa_kwh = tarifa.valor;
      resp.calculo.passos.push(`custo = ${r2(kwh)} x ${tarifa.valor} = ${resp.custo}`);
      resp.aviso = "Custo so com a tarifa informada por quem chama, sem impostos nem bandeiras: a conta da distribuidora tem mais componentes.";
    }
    return json(resp);
  }
  if (tipo === "ohm") {
    const V = num(params, "tensao_v", {}), I = num(params, "corrente_a", {}), R = num(params, "resistencia_ohm", {}), P = num(params, "potencia_w", {});
    const dados = [["tensao_v", V], ["corrente_a", I], ["resistencia_ohm", R], ["potencia_w", P]].filter(([, x]) => x.valor !== undefined);
    if (dados.length !== 2) return erro400("parametros", "Informe exatamente dois entre tensao_v, corrente_a, resistencia_ohm e potencia_w.");
    for (const [n, x] of dados) if (x.erro || x.valor <= 0) return erro400(n, "Deve ser numero positivo.");
    let v = V.valor, i = I.valor, r = R.valor, p = P.valor;
    if (v !== undefined && i !== undefined) { r = v / i; p = v * i; }
    else if (v !== undefined && r !== undefined) { i = v / r; p = v * v / r; }
    else if (v !== undefined && p !== undefined) { i = p / v; r = v / i; }
    else if (i !== undefined && r !== undefined) { v = i * r; p = i * i * r; }
    else if (i !== undefined && p !== undefined) { v = p / i; r = v / i; }
    else if (r !== undefined && p !== undefined) { v = Math.sqrt(p * r); i = p / v; }
    return json({ ok: true, tipo, tensao_v: Math.round(v * 10000) / 10000, corrente_a: Math.round(i * 10000) / 10000, resistencia_ohm: Math.round(r * 10000) / 10000, potencia_w: Math.round(p * 10000) / 10000,
      calculo: { formula: "Lei de Ohm: V = I x R; P = V x I (e as combinacoes P = I^2 x R, P = V^2 / R)", fatores: { informados: dados.map(([n]) => n) }, passos: [`V = ${Math.round(v * 10000) / 10000} V`, `I = ${Math.round(i * 10000) / 10000} A`, `R = ${Math.round(r * 10000) / 10000} ohm`, `P = ${Math.round(p * 10000) / 10000} W`] },
      aviso: "Circuito resistivo ideal em corrente continua ou valor eficaz simples. Nao cobre fator de potencia nem dimensionamento de cabos e disjuntores." });
  }
  return erro400("tipo", "Tipo nao suportado.");
}

// ---- combustivel e viagem ----
function combustivel(params) {
  const dist = num(params, "distancia_km", {});
  const litros = num(params, "litros", {});
  const consumo = num(params, "consumo_km_l", {});
  const preco = num(params, "preco_litro", {});
  if (dist.valor !== undefined && litros.valor !== undefined && litros.valor > 0 && consumo.valor === undefined) {
    const media = dist.valor / litros.valor;
    const resp = { ok: true, modo: "media", consumo_km_l: r2(media), calculo: { formula: "consumo medio = distancia / litros", fatores: { distancia_km: dist.valor, litros: litros.valor }, passos: [`${dist.valor} / ${litros.valor} = ${r2(media)} km/L`] } };
    return json(resp);
  }
  if (dist.valor === undefined || consumo.valor === undefined || consumo.valor <= 0)
    return erro400("parametros", "Para custo de viagem informe distancia_km e consumo_km_l; para media informe distancia_km e litros.");
  const lts = dist.valor / consumo.valor;
  const resp = { ok: true, modo: "viagem", litros: r2(lts), calculo: { formula: "litros = distancia / consumo; custo = litros x preco do litro", fatores: { distancia_km: dist.valor, consumo_km_l: consumo.valor }, passos: [`litros = ${dist.valor} / ${consumo.valor} = ${r2(lts)} L`] } };
  if (preco.valor !== undefined) {
    resp.custo = r2(lts * preco.valor);
    resp.calculo.fatores.preco_litro = preco.valor;
    resp.calculo.passos.push(`custo = ${r2(lts)} x ${preco.valor} = ${resp.custo}`);
    resp.aviso = "Preco do litro informado por quem chama; a API nao tem preco de combustivel de mercado (preco de referencia e da cotacao-pro quando houver).";
  }
  return json(resp);
}

// ---- conversoes de unidades (fatores exatos de definicao) ----
// Nenhuma API dele converte unidades; cambio de moeda e da cotacao-pro e fica fora.
const CONVERSOES = {
  "comprimento": { base: "m", unidades: { "mm": 0.001, "cm": 0.01, "m": 1, "km": 1000, "pol": 0.0254, "pe": 0.3048, "milha": 1609.344 } },
  "area": { base: "m2", unidades: { "cm2": 0.0001, "m2": 1, "km2": 1000000, "hectare": 10000, "pe2": 0.09290304 } },
  "volume": { base: "m3", unidades: { "ml": 0.000001, "litro": 0.001, "cm3": 0.000001, "m3": 1, "galao_us": 0.003785411784 } },
  "massa": { base: "kg", unidades: { "g": 0.001, "kg": 1, "tonelada": 1000, "libra": 0.45359237, "onca": 0.028349523125 } },
  "pressao": { base: "Pa", unidades: { "pa": 1, "kpa": 1000, "bar": 100000, "atm": 101325, "psi": 6894.757293168, "mmhg": 133.322387415 } },
  "velocidade": { base: "m/s", unidades: { "m_s": 1, "km_h": 1 / 3.6, "mph": 0.44704, "no": 0.514444444 } }
};
function conversao(params) {
  const cat = (params.get("categoria") || "").toLowerCase();
  const de = (params.get("de") || "").toLowerCase(), para = (params.get("para") || "").toLowerCase();
  const brutoV = params.get("valor");
  if (brutoV === null || brutoV === "" || !Number.isFinite(Number(String(brutoV).replace(",", "."))))
    return erro400("valor", "Obrigatorio e numerico (negativo so em temperatura).");
  const vBruto = Number(String(brutoV).replace(",", "."));
  if (cat === "temperatura") {
    const un = ["c", "f", "k"];
    if (!un.includes(de) || !un.includes(para)) return erro400("de/para", "Temperatura: use c, f ou k.");
    let celsius = de === "c" ? vBruto : de === "f" ? (vBruto - 32) * 5 / 9 : vBruto - 273.15;
    const res = para === "c" ? celsius : para === "f" ? celsius * 9 / 5 + 32 : celsius + 273.15;
    return json({ ok: true, categoria: cat, de, para, valor: vBruto, resultado: Math.round(res * 10000) / 10000,
      calculo: { formula: "via Celsius: F = C x 9/5 + 32; K = C + 273,15", fatores: {}, passos: [`${vBruto} ${de} = ${Math.round(res * 10000) / 10000} ${para}`] } });
  }
  const grupo = CONVERSOES[cat];
  if (!grupo) return erro400("categoria", "Use comprimento, area, volume, massa, temperatura, pressao ou velocidade. Cambio de moeda e da cotacao-pro, nao desta API.");
  if (grupo.unidades[de] === undefined || grupo.unidades[para] === undefined)
    return erro400("de/para", `Unidades de ${cat}: ${Object.keys(grupo.unidades).join(", ")}.`);
  if (vBruto < 0) return erro400("valor", "Valor negativo so faz sentido em temperatura.");
  const base = vBruto * grupo.unidades[de];
  const res = base / grupo.unidades[para];
  return json({ ok: true, categoria: cat, de, para, valor: vBruto, resultado: Math.round(res * 1000000) / 1000000,
    calculo: { formula: `valor x fator(${de}) / fator(${para}), com a base em ${grupo.base}`, fatores: { [`fator_${de}`]: grupo.unidades[de], [`fator_${para}`]: grupo.unidades[para] }, passos: [`${vBruto} ${de} = ${Math.round(base * 1000000) / 1000000} ${grupo.base} = ${Math.round(res * 1000000) / 1000000} ${para}`] } });
}

// ---- paginas e spec ----
const ROTAS = [
  { metodo: "GET", caminho: "/api/calculos/aco/peso", descricao: "Peso de peca de aco por formula: chapa, barras, tubo, cantoneira, viga por dimensoes ou perfil tabelado." },
  { metodo: "GET", caminho: "/api/calculos/aco/perfis", descricao: "Tabela embutida de perfis W (kg/m nominal) e as formulas usadas." },
  { metodo: "GET", caminho: "/api/calculos/preco", descricao: "Preco final a partir de base, margem (%) e imposto (%), com a conta aberta." },
  { metodo: "GET", caminho: "/api/calculos/frete", descricao: "Frete por formula: peso x distancia x valor por kg/km informado por quem chama." },
  { metodo: "GET", caminho: "/api/calculos/materiais", descricao: "Tabela de densidades dos materiais (kg/m3) usadas no peso por material." },
  { metodo: "GET", caminho: "/api/calculos/materiais/peso", descricao: "Peso de peca por material (aco, inox, aluminio, cobre, latao, vidro, madeira) pelo mesmo motor geometrico do aco." },
  { metodo: "GET", caminho: "/api/calculos/geometria/area", descricao: "Area por forma: retangulo, quadrado, circulo, triangulo, trapezio." },
  { metodo: "GET", caminho: "/api/calculos/geometria/volume", descricao: "Volume por forma: caixa, cilindro, esfera, cone e tanque cilindrico deitado com nivel." },
  { metodo: "GET", caminho: "/api/calculos/construcao/concreto", descricao: "Volume de concreto (com perda) e sacos de cimento se o consumo por m3 for informado." },
  { metodo: "GET", caminho: "/api/calculos/construcao/tijolos", descricao: "Quantidade estimada de tijolos/blocos por parede, com aberturas, junta e perda." },
  { metodo: "GET", caminho: "/api/calculos/construcao/tinta", descricao: "Litros de tinta estimados por area util, demaos e cobertura informada." },
  { metodo: "GET", caminho: "/api/calculos/construcao/piso", descricao: "Pecas de piso por area, com perda e caixas se informado." },
  { metodo: "GET", caminho: "/api/calculos/financeiro/porcentagem", descricao: "Porcentagem generica: quanto e X% de Y, parte em %, variacao percentual." },
  { metodo: "GET", caminho: "/api/calculos/financeiro/regra-de-tres", descricao: "Regra de tres direta e inversa." },
  { metodo: "GET", caminho: "/api/calculos/eletrica/consumo", descricao: "Consumo eletrico (kWh) e custo com a tarifa informada." },
  { metodo: "GET", caminho: "/api/calculos/eletrica/ohm", descricao: "Lei de Ohm: dados dois entre V, I, R e P, calcula os outros dois." },
  { metodo: "GET", caminho: "/api/calculos/combustivel", descricao: "Consumo medio (km/L) e custo de viagem com o preco do litro informado." },
  { metodo: "GET", caminho: "/api/calculos/conversao", descricao: "Conversao de unidades: comprimento, area, volume, massa, temperatura, pressao, velocidade." },
  { metodo: "GET", caminho: "/health", descricao: "Saude do servico." },
  { metodo: "GET", caminho: "/openapi.json", descricao: "Especificacao OpenAPI." },
  { metodo: "GET", caminho: "/fontes", descricao: "O que e formula, o que e tabela e o que depende de parametro." }
];
function spec() {
  const op = (summary, params) => ({
    get: {
      summary,
      parameters: params.map(([name, desc, req]) => ({ name, in: "query", required: !!req, description: desc, schema: { type: "number" } })),
      responses: {
        "200": { description: "Resultado com a conta aberta no campo calculo." },
        "400": { description: "Parametro ausente ou invalido." },
        "405": { description: "Metodo de escrita ou exclusao recusado." },
        "429": { description: "Cota por IP excedida (60/min, 1000/dia, contagem aproximada por isolate).", headers: { "Retry-After": { schema: { type: "integer" } } } }
      }
    }
  });
  const tipoParam = ["tipo", "chapa | barra-redonda | barra-quadrada | barra-retangular | tubo | cantoneira | viga | perfil-tabelado", 1];
  return {
    openapi: "3.0.3",
    info: {
      title: "Calculos Pro API",
      version: VERSAO,
      description: "API geral de calculos por formula fechada: peso de aco e de outros materiais por geometria x densidade, geometria (areas e volumes, inclusive tanque cilindrico deitado), estimativas de construcao (concreto, tijolos, tinta, piso), financeiro generico (porcentagem e regra de tres; juros, desconto, margem e markup sao da financeiro-pro), eletrica basica (consumo e Lei de Ohm), combustivel/viagem, conversoes de unidades (cambio e da cotacao-pro), preco com margem e imposto e frete por parametros. Sem banco, sem coleta externa e sem tabela de transportadora ou de fabricante: o que e formula vem explicado na resposta, e o que depende de parametro ou e estimativa esta declarado. Leitura publica sem chave; escrita e exclusao recusadas com 405. Cota: 60 requisicoes por minuto e 1000 por dia por IP, contagem aproximada por isolate."
    },
    servers: [{ url: "/" }],
    paths: {
      "/health": op("Saude do servico", []),
      "/api/calculos": op("Indice das rotas de calculo", []),
      "/api/calculos/aco/peso": op("Peso de peca de aco", [tipoParam,
        ["espessura_mm", "Espessura (chapa, cantoneira)"], ["largura_mm", "Largura (chapa, barra-retangular)"], ["comprimento_mm", "Comprimento da peca"],
        ["diametro_mm", "Diametro (barra-redonda)"], ["lado_mm", "Lado (barra-quadrada)"], ["altura_mm", "Altura (barra-retangular, viga)"],
        ["diametro_externo_mm", "Diametro externo (tubo)"], ["diametro_interno_mm", "Diametro interno (tubo)"], ["espessura_parede_mm", "Parede (tubo, alternativa ao interno)"],
        ["largura_aba_mm", "Largura da aba (cantoneira, viga)"], ["espessura_alma_mm", "Espessura da alma (viga)"], ["espessura_aba_mm", "Espessura da aba (viga)"],
        ["designacao", "Designacao de perfil W da tabela (perfil-tabelado)"], ["peso_por_metro_kg_m", "Peso por metro informado (perfil-tabelado)"],
        ["densidade_kg_m3", "Densidade, padrao 7850"], ["quantidade", "Quantidade de pecas, padrao 1"]]),
      "/api/calculos/aco/perfis": op("Tabela de perfis W e formulas", []),
      "/api/calculos/preco": op("Preco com margem e imposto", [["custo", "Valor base"], ["peso_kg", "Peso (alternativa a custo, com preco_por_kg)"], ["preco_por_kg", "Preco por kg"], ["margem_pct", "Margem em %"], ["imposto_pct", "Imposto em %"], ["quantidade", "Quantidade"], ["frete", "Frete somado no fim"]]),
      "/api/calculos/materiais": op("Densidades dos materiais", []),
      "/api/calculos/materiais/peso": op("Peso por material", [["material", "aco | inox | aluminio | cobre | latao | vidro | madeira", 1], ["forma", "chapa | barra-redonda | barra-quadrada | barra-retangular | tubo", 1], ["espessura_mm", "Espessura (chapa)"], ["largura_mm", "Largura"], ["comprimento_mm", "Comprimento"], ["diametro_mm", "Diametro (redonda)"], ["lado_mm", "Lado (quadrada)"], ["altura_mm", "Altura (retangular)"], ["diametro_externo_mm", "Externo (tubo)"], ["diametro_interno_mm", "Interno (tubo)"], ["espessura_parede_mm", "Parede (tubo)"], ["densidade_kg_m3", "Densidade alternativa a tabela"], ["quantidade", "Quantidade, padrao 1"]]),
      "/api/calculos/geometria/area": op("Area por forma", [["forma", "retangulo | quadrado | circulo | triangulo | trapezio", 1], ["base_m", "Base"], ["altura_m", "Altura"], ["lado_m", "Lado (quadrado)"], ["raio_m", "Raio (circulo)"], ["base_maior_m", "Base maior (trapezio)"], ["base_menor_m", "Base menor (trapezio)"]]),
      "/api/calculos/geometria/volume": op("Volume por forma", [["forma", "caixa | cilindro | esfera | cone | tanque-deitado", 1], ["comprimento_m", "Comprimento"], ["largura_m", "Largura (caixa)"], ["altura_m", "Altura"], ["raio_m", "Raio"], ["nivel_m", "Nivel do liquido (tanque-deitado)"]]),
      "/api/calculos/construcao/concreto": op("Volume de concreto", [["comprimento_m", "Comprimento"], ["largura_m", "Largura"], ["espessura_m", "Espessura"], ["volume_m3", "Volume direto, alternativa as dimensoes"], ["perda_pct", "Perda em %"], ["consumo_cimento_kg_m3", "Consumo de cimento por m3 (habilita sacos de 50 kg)"]]),
      "/api/calculos/construcao/tijolos": op("Tijolos/blocos por parede", [["comprimento_m", "Comprimento da parede", 1], ["altura_m", "Altura da parede", 1], ["area_aberturas_m2", "Portas e janelas somadas"], ["comprimento_bloco_m", "Comprimento do bloco", 1], ["altura_bloco_m", "Altura do bloco", 1], ["junta_m", "Junta, padrao 0,01"], ["perda_pct", "Perda em %"]]),
      "/api/calculos/construcao/tinta": op("Tinta por area", [["comprimento_m", "Comprimento", 1], ["altura_m", "Altura", 1], ["area_aberturas_m2", "Aberturas somadas"], ["demaos", "Demaos, padrao 2"], ["cobertura_m2_por_litro", "Cobertura por litro e demao, padrao 10 (parametro)"]]),
      "/api/calculos/construcao/piso": op("Piso por area", [["area_m2", "Area", 1], ["comprimento_peca_m", "Comprimento da peca", 1], ["largura_peca_m", "Largura da peca", 1], ["perda_pct", "Perda em %, padrao 10"], ["pecas_por_caixa", "Pecas por caixa (habilita caixas)"]]),
      "/api/calculos/financeiro/porcentagem": op("Porcentagem generica", [["operacao", "de | parte | variacao, padrao de"], ["percentual", "Percentual (operacao de)"], ["valor", "Valor (operacao de)"], ["parte", "Parte (operacao parte)"], ["total", "Total (operacao parte)"], ["de", "Valor inicial (variacao)"], ["para", "Valor final (variacao)"]]),
      "/api/calculos/financeiro/regra-de-tres": op("Regra de tres", [["a", "a", 1], ["b", "b", 1], ["c", "c", 1], ["modo", "direta | inversa, padrao direta"]]),
      "/api/calculos/eletrica/consumo": op("Consumo eletrico", [["potencia_kw", "Potencia em kW"], ["potencia_w", "Potencia em W (alternativa)"], ["horas_por_dia", "Horas por dia", 1], ["dias", "Dias, padrao 30"], ["tarifa_kwh", "Tarifa por kWh (habilita custo)"]]),
      "/api/calculos/eletrica/ohm": op("Lei de Ohm", [["tensao_v", "Tensao V"], ["corrente_a", "Corrente A"], ["resistencia_ohm", "Resistencia ohm"], ["potencia_w", "Potencia W"]]),
      "/api/calculos/combustivel": op("Combustivel e viagem", [["distancia_km", "Distancia"], ["litros", "Litros (modo media)"], ["consumo_km_l", "Consumo km/L (modo viagem)"], ["preco_litro", "Preco do litro (habilita custo)"]]),
      "/api/calculos/conversao": op("Conversao de unidades", [["categoria", "comprimento | area | volume | massa | temperatura | pressao | velocidade", 1], ["de", "Unidade de origem", 1], ["para", "Unidade de destino", 1], ["valor", "Valor", 1]]),
      "/api/calculos/frete": op("Frete por formula", [["peso_kg", "Peso total em kg", 1], ["distancia_km", "Distancia em km", 1], ["valor_por_kg_km", "Valor por kg/km de quem chama", 1], ["valor_minimo", "Piso do frete"], ["adicional_fixo", "Valor fixo somado no fim"]])
    }
  };
}
function pagina(titulo, corpo) {
  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${titulo}</title>
<style>body{font-family:system-ui,sans-serif;margin:0;background:#0e1512;color:#e8ece9}main{max-width:860px;margin:0 auto;padding:24px 16px 48px}a{color:#7fd08c}code{background:#1a2420;padding:2px 6px;border-radius:4px}li{margin:6px 0}.back{display:inline-block;margin-bottom:16px}</style></head>
<body><main><a class="back nav-link" href="https://ponteshub.com.br/#catalogo">← Voltar ao catálogo</a>${corpo}</main></body></html>`;
}
function paginaRaiz() {
  const itens = ROTAS.map(r => `<li><code>${r.metodo} ${r.caminho}</code> — ${r.descricao}</li>`).join("");
  return pagina("calculos-pro", `
<h1>calculos-pro</h1>
<p>API geral de calculos por formula fechada: peso de aco e de outros materiais, geometria, estimativas de construcao, financeiro generico, eletrica basica, combustivel, conversoes de unidades, preco com margem e imposto, e frete por peso e distancia. Sem chave, somente leitura.</p>
<h2>O que faz</h2><ul>${itens}</ul>
<h2>O que nao faz</h2>
<ul><li>Nao tem preco de aco nem de frete de mercado: margem, imposto e valor por kg/km sao de quem chama.</li>
<li>Nao faz juros, desconto, margem nem markup: isso e da financeiro-pro. Nao converte moeda: cambio e da cotacao-pro.</li>
<li>Estimativa de construcao nao e orcamento de obra: e geometria com os parametros informados, sem tabela de fabricante.</li>
<li>Nao guarda nada: nenhum calculo e salvo, nenhum dado fica na API.</li>
<li>Peso e resultado de formula com a densidade informada, nao peso de balanca.</li></ul>
<h2>Como usar</h2>
<p>Exemplo: <code>GET /api/calculos/aco/peso?tipo=chapa&amp;espessura_mm=6&amp;largura_mm=1000&amp;comprimento_mm=2000</code></p>
<p>Exemplo: <code>GET /api/calculos/preco?custo=100&amp;margem_pct=30&amp;imposto_pct=12</code></p>
<h2>Como não usar</h2>
<ul><li>Nao trate o peso calculado como peso fiscal ou de balanca.</li>
<li>Nao espere tabela de transportadora: a rota de frete so aplica a formula com os seus numeros.</li>
<li>Escrita e exclusao sao recusadas com 405; a cota e 60/min e 1000/dia por IP.</li></ul>
<p><a href="/fontes">Fontes e limites</a> · <a href="/health">Health</a> · <a href="/openapi.json">OpenAPI</a></p>`);
}
function paginaFontes() {
  return pagina("calculos-pro — fontes", `
<h1>Fontes e limites</h1>
<h2>Formula (fato)</h2>
<ul><li>Peso de chapa, barras, tubo, cantoneira e viga sai da geometria da secao vezes a densidade. Densidade padrao do aco carbono: 7850 kg/m3, valor usual de tabela; pode ser trocada pelo parametro densidade_kg_m3.</li>
<li>Cantoneira e viga usam secao retangular composta, sem filetes nem abas inclinadas: o peso real varia com o fabricante.</li></ul>
<h2>Tabela (valor nominal)</h2>
<ul><li>Perfis W: a massa em kg/m e o segundo numero da propria designacao (W310x39 = 39 kg/m nominais), padrao das tabelas de perfis. Valor nominal, nao medido.</li></ul>
<h2>Parametro de quem chama (nao e dado da API)</h2>
<ul><li>Margem, imposto, preco por kg, valor por kg/km, valor minimo e adicional de frete sao informados na chamada. A API aplica a conta e devolve os fatores usados.</li>
<li>A API nao tem tabela de transportadora, preco de mercado de aco nem aliquota de imposto de produto nenhum.</li></ul>
<h2>Formula (fato) — expansao</h2>
<ul><li>Geometria: areas e volumes por formula fechada. O tanque cilindrico deitado usa a area do segmento circular com o nivel informado: r^2 x acos((r-nivel)/r) - (r-nivel) x raiz(2rn - n^2), vezes o comprimento.</li>
<li>Eletrica: consumo = potencia x tempo; Lei de Ohm V = I x R e P = V x I, circuito resistivo ideal.</li>
<li>Conversoes: fatores de definicao (polegada = 25,4 mm exatos, libra = 0,45359237 kg exata, psi e atm pelos valores padrao). Temperatura via Celsius.</li></ul>
<h2>Tabela (valor nominal) — expansao</h2>
<ul><li>Densidades: aco 7850, inox 7900, aluminio 2700, cobre 8960, latao 8500, vidro 2500 kg/m3, valores usuais. Madeira 600 kg/m3 e nominal: varia por especie e umidade, e a resposta declara isso.</li></ul>
<h2>Estimativa por parametro (nao e dado da API)</h2>
<ul><li>Construcao: concreto e so volume geometrico (traco e consumo sao do projeto; sacos so saem com o consumo por m3 informado). Tijolos usam a medida do bloco e a junta informadas. Tinta usa a cobertura informada (padrao 10 m2/L por demao, parametro, nao dado de fabricante). Piso usa a perda informada (padrao 10%).</li>
<li>Financeiro generico aqui e so porcentagem e regra de tres: juros simples e compostos, desconto, margem e markup ja existem na financeiro-pro e nao foram duplicados.</li>
<li>Combustivel: preco do litro e de quem chama. Cambio de moeda e da cotacao-pro e nao foi duplicado.</li></ul>
<h2>Cotacao de minerio</h2>
<ul><li>Preco de minerio de ferro e da cotacao-pro, nao desta API. La o valor e referencia embutida declarada na spec, sem coleta automatica ao vivo.</li></ul>`);
}

// ---- roteador ----
async function tratar(req) {
  const url = new URL(req.url);
  const caminho = url.pathname.replace(/\/+$/, "") || "/";
  const metodo = req.method.toUpperCase();

  if (metodo === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization, x-api-key, If-None-Match",
        "X-RateLimit-Limit": String(LIM_MIN),
        "X-RateLimit-Policy": `${LIM_MIN};w=60, ${LIM_DIA};w=86400`,
        "X-RateLimit-Scope": "per-isolate-ip"
      }
    });
  }
  if (metodo !== "GET" && metodo !== "HEAD") {
    return json({ ok: false, erro: "METODO_NAO_PERMITIDO", mensagem: "API somente leitura: escrita e exclusao sao recusadas." }, 405, { Allow: "GET, HEAD, OPTIONS" });
  }

  const ip = req.headers.get("cf-connecting-ip") || "local";
  const lim = limitar(ip);
  const headersLim = {
    "X-RateLimit-Limit": String(LIM_MIN),
    "X-RateLimit-Policy": `${LIM_MIN};w=60, ${LIM_DIA};w=86400`,
    "X-RateLimit-Scope": "per-isolate-ip",
    "X-RateLimit-Remaining": String(lim.restante),
    "X-RateLimit-Remaining-Estimated": "true"
  };
  if (lim.excedeu) {
    return json({ ok: false, erro: "RATE_LIMIT_EXCEEDED", mensagem: "Cota por IP excedida. Contagem aproximada por isolate." }, 429, { ...headersLim, "Retry-After": String(lim.retry) });
  }

  let resp;
  if (caminho === "/health") {
    resp = json({ ok: true, servico: SERVICO, status: "operacional", version: VERSAO, semChave: true, limiteSemChave: "60/min, 1000/dia por IP (aproximado, por isolate)", descricao: "API geral de calculos por formula fechada: materiais, geometria, construcao, financeiro generico, eletrica, combustivel, conversoes, preco e frete por parametros. Sem banco e sem coleta externa." }, 200, headersLim);
  } else if (caminho === "/openapi.json") {
    const corpo = JSON.stringify(spec(), null, 2);
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(corpo));
    const hex = [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
    const etag = `W/"calculos-openapi-${hex.slice(0, 16)}"`;
    if (req.headers.get("if-none-match") === etag) {
      resp = new Response(null, { status: 304, headers: { ETag: etag, "Access-Control-Allow-Origin": "*" } });
    } else {
      resp = new Response(corpo, { status: 200, headers: { "Content-Type": "application/json; charset=utf-8", "Content-Length": String(corpo.length), ETag: etag, "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, If-None-Match", ...headersLim } });
    }
  } else if (caminho === "/fontes") {
    const html = paginaFontes();
    resp = new Response(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Content-Length": String(new TextEncoder().encode(html).length), "Access-Control-Allow-Origin": "*", ...headersLim } });
  } else if (caminho === "/") {
    if ((req.headers.get("accept") || "").includes("text/html")) {
      const html = paginaRaiz();
      resp = new Response(html, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Content-Length": String(new TextEncoder().encode(html).length), "Access-Control-Allow-Origin": "*", ...headersLim } });
    } else {
      resp = json({ ok: true, servico: SERVICO, version: VERSAO, rotas: ROTAS, fontes: "/fontes", spec: "/openapi.json" }, 200, headersLim);
    }
  } else if (caminho === "/api/calculos") {
    resp = json({ ok: true, rotas: ROTAS }, 200, headersLim);
  } else if (caminho === "/api/calculos/aco/peso") {
    resp = pesoAco(url.searchParams);
    for (const [k, v] of Object.entries(headersLim)) resp.headers.set(k, v);
  } else if (caminho === "/api/calculos/aco/perfis") {
    resp = json({ ok: true, perfis_w_kg_m: PERFIS_W, formulas: { cantoneira: "area = espessura x (2 x largura_aba - espessura)", viga: "area = 2 x largura_aba x espessura_aba + (altura - 2 x espessura_aba) x espessura_alma" }, aviso: "Massa nominal da designacao W; confira tolerancia com o fabricante." }, 200, headersLim);
  } else if (caminho === "/api/calculos/preco") {
    resp = preco(url.searchParams);
    for (const [k, v] of Object.entries(headersLim)) resp.headers.set(k, v);
  } else if (caminho === "/api/calculos/frete") {
    resp = frete(url.searchParams);
    for (const [k, v] of Object.entries(headersLim)) resp.headers.set(k, v);
  } else if (caminho === "/api/calculos/materiais") {
    resp = json({ ok: true, densidades_kg_m3: MATERIAIS, aviso: "Valores usuais de tabela. Madeira (600) e nominal e varia por especie e umidade; qualquer material aceita densidade_kg_m3 informada." }, 200, headersLim);
  } else if (caminho === "/api/calculos/materiais/peso") {
    resp = pesoMaterial(url.searchParams);
    for (const [k, v] of Object.entries(headersLim)) resp.headers.set(k, v);
  } else if (caminho === "/api/calculos/geometria/area") {
    resp = geoArea(url.searchParams);
    for (const [k, v] of Object.entries(headersLim)) resp.headers.set(k, v);
  } else if (caminho === "/api/calculos/geometria/volume") {
    resp = geoVolume(url.searchParams);
    for (const [k, v] of Object.entries(headersLim)) resp.headers.set(k, v);
  } else if (caminho === "/api/calculos/construcao/concreto") {
    resp = construcao(url.searchParams, "concreto");
    for (const [k, v] of Object.entries(headersLim)) resp.headers.set(k, v);
  } else if (caminho === "/api/calculos/construcao/tijolos") {
    resp = construcao(url.searchParams, "tijolos");
    for (const [k, v] of Object.entries(headersLim)) resp.headers.set(k, v);
  } else if (caminho === "/api/calculos/construcao/tinta") {
    resp = construcao(url.searchParams, "tinta");
    for (const [k, v] of Object.entries(headersLim)) resp.headers.set(k, v);
  } else if (caminho === "/api/calculos/construcao/piso") {
    resp = construcao(url.searchParams, "piso");
    for (const [k, v] of Object.entries(headersLim)) resp.headers.set(k, v);
  } else if (caminho === "/api/calculos/financeiro/porcentagem") {
    resp = finGenerico(url.searchParams, "porcentagem");
    for (const [k, v] of Object.entries(headersLim)) resp.headers.set(k, v);
  } else if (caminho === "/api/calculos/financeiro/regra-de-tres") {
    resp = finGenerico(url.searchParams, "regra-de-tres");
    for (const [k, v] of Object.entries(headersLim)) resp.headers.set(k, v);
  } else if (caminho === "/api/calculos/eletrica/consumo") {
    resp = eletrica(url.searchParams, "consumo");
    for (const [k, v] of Object.entries(headersLim)) resp.headers.set(k, v);
  } else if (caminho === "/api/calculos/eletrica/ohm") {
    resp = eletrica(url.searchParams, "ohm");
    for (const [k, v] of Object.entries(headersLim)) resp.headers.set(k, v);
  } else if (caminho === "/api/calculos/combustivel") {
    resp = combustivel(url.searchParams);
    for (const [k, v] of Object.entries(headersLim)) resp.headers.set(k, v);
  } else if (caminho === "/api/calculos/conversao") {
    resp = conversao(url.searchParams);
    for (const [k, v] of Object.entries(headersLim)) resp.headers.set(k, v);
  } else {
    resp = json({ ok: false, erro: "ROTA_NAO_ENCONTRADA", caminho }, 404, headersLim);
  }

  if (metodo === "HEAD") {
    const corpo = await resp.text();
    const h = new Headers(resp.headers);
    h.set("Content-Length", String(new TextEncoder().encode(corpo).length));
    return new Response(null, { status: resp.status, headers: h });
  }
  return resp;
}

// --- lote filas 302/310/346 (2026-12-28): Content-Language pt-BR ---
// Wrapper mais externo: carimba Content-Language: pt-BR em toda resposta
// que ainda nao traz o header (padrao do rollout da fila 346 nas irmas).
// Corpo, status e demais headers intactos; em erro, devolve a resposta original.
async function __calculosCLFetch(request, env, ctx) {
  const res = await tratar(request);
  try {
    if (res.headers.get("Content-Language")) return res;
    const headers = new Headers(res.headers);
    headers.set("Content-Language", "pt-BR");
    if (res.status === 204 || res.status === 304) {
      return new Response(null, { status: res.status, statusText: res.statusText, headers });
    }
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  } catch (e) { /* qualquer erro aqui devolve a resposta original */ }
  return res;
}
export default { fetch: __calculosCLFetch };
