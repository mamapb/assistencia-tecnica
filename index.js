const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
const path = require("path");
const crypto = require("crypto");

const app = express();

// Proteção específica do Financeiro
// Senha padrão inicial: 25021984
const SENHA_FINANCEIRO = process.env.FINANCEIRO_SENHA || "25021984";
let tokenFinanceiro = null;

app.use(express.json());
app.use(cors());
app.use(express.static(path.join(__dirname, "public")));

mongoose.connect(
  process.env.MONGO_URI || "mongodb://127.0.0.1:27017/assistencia"
);

mongoose.connection.on("connected", () => {
  console.log("Banco conectado 🚀");
});

mongoose.connection.on("error", (err) => {
  console.log("Erro no banco:", err);
});

const Cliente = mongoose.model("Cliente", {
  nome: String,
  telefone: String
});

const OS = mongoose.model("OS", {
  numeroOS: Number,
  cliente: String,
  equipamento: String,
  defeito: String,
  status: String,
  valor: Number,
  obs: String,
  itens: {
    carregador: Boolean,
    bateria: Boolean,
    bolsa: Boolean,
    cabo: Boolean,
    fonte: Boolean,
    mouse: Boolean,
    outroCheck: Boolean,
    outroTexto: String
  },
  data: {
    type: Date,
    default: Date.now
  },
  dataSaida: {
    type: Date,
    default: null
  }
});

// ---------- Clientes: normalização e verificação de duplicados ----------
function normalizarNome(txt) {
  return String(txt || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function normalizarTelefone(txt) {
  let digitos = String(txt || "").replace(/\D/g, "");
  if (digitos.length > 11 && digitos.startsWith("55")) digitos = digitos.slice(2);
  return digitos;
}

// Retorna { tipo: "nome" | "telefone", cliente } ou null
async function buscarDuplicado(nome, telefone, ignorarId) {
  const todos = await Cliente.find();
  const outros = todos.filter(c => !ignorarId || String(c._id) !== String(ignorarId));

  const n = normalizarNome(nome);
  const porNome = outros.find(c => normalizarNome(c.nome) === n);
  if (porNome) return { tipo: "nome", cliente: porNome };

  const t = normalizarTelefone(telefone);
  if (t) {
    const porTel = outros.find(c => normalizarTelefone(c.telefone) === t);
    if (porTel) return { tipo: "telefone", cliente: porTel };
  }

  return null;
}

function respostaDuplicado(res, dup) {
  const c = dup.cliente;
  const msg = dup.tipo === "nome"
    ? `Já existe um cliente chamado "${c.nome}" (${c.telefone || "sem telefone"}).`
    : `Este telefone já está cadastrado para "${c.nome}".`;

  return res.status(409).json({
    msg,
    tipo: dup.tipo,
    existente: { nome: c.nome, telefone: c.telefone }
  });
}

app.post("/clientes", async (req, res) => {
  try {
    const nome = String(req.body?.nome || "").trim();
    const telefone = String(req.body?.telefone || "").trim();

    if (!nome || !telefone) {
      return res.status(400).json({ msg: "Preencha nome e telefone" });
    }

    const dup = await buscarDuplicado(nome, telefone);

    // Nome repetido é sempre bloqueado (a OS é ligada ao cliente pelo nome).
    // Telefone repetido só passa se o usuário confirmar (forcar: true).
    if (dup && (dup.tipo === "nome" || !req.body.forcar)) {
      return respostaDuplicado(res, dup);
    }

    await Cliente.create({ nome, telefone });
    res.json({ msg: "Cliente cadastrado" });
  } catch (error) {
    res.status(500).json({ msg: "Erro ao cadastrar cliente" });
  }
});

app.put("/clientes/:id", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ msg: "Cliente inválido" });
    }

    const atual = await Cliente.findById(req.params.id);
    if (!atual) {
      return res.status(404).json({ msg: "Cliente não encontrado" });
    }

    const nome = String(req.body?.nome || "").trim();
    const telefone = String(req.body?.telefone || "").trim();

    if (!nome || !telefone) {
      return res.status(400).json({ msg: "Preencha nome e telefone" });
    }

    const dup = await buscarDuplicado(nome, telefone, req.params.id);
    if (dup && (dup.tipo === "nome" || !req.body.forcar)) {
      return respostaDuplicado(res, dup);
    }

    const nomeAntigo = atual.nome;

    atual.nome = nome;
    atual.telefone = telefone;
    await atual.save();

    // As OS guardam o nome do cliente como texto: acompanha a renomeação
    let osAtualizadas = 0;
    if (nomeAntigo !== nome) {
      const r = await OS.updateMany({ cliente: nomeAntigo }, { cliente: nome });
      osAtualizadas = r.modifiedCount || 0;
    }

    res.json({ msg: "Cliente atualizado", osAtualizadas });
  } catch (error) {
    res.status(500).json({ msg: "Erro ao editar cliente" });
  }
});

app.delete("/clientes/:id", async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(400).json({ msg: "Cliente inválido" });
    }

    const removido = await Cliente.findByIdAndDelete(req.params.id);
    if (!removido) {
      return res.status(404).json({ msg: "Cliente não encontrado" });
    }

    res.json({ msg: "Cliente excluído" });
  } catch (error) {
    res.status(500).json({ msg: "Erro ao excluir cliente" });
  }
});

app.get("/clientes", async (req, res) => {
  try {
    const clientes = await Cliente.find().sort({ nome: 1 });
    res.set("Cache-Control", "no-store");
    res.json(clientes);
  } catch (error) {
    res.status(500).json({ msg: "Erro ao buscar clientes" });
  }
});

app.post("/os", async (req, res) => {
  try {
    const ultimaOS = await OS.findOne().sort({ numeroOS: -1 });
    const proximoNumero = ultimaOS ? ultimaOS.numeroOS + 1 : 1001;

    const novaOS = await OS.create({
      numeroOS: proximoNumero,
      cliente: req.body.cliente,
      equipamento: req.body.equipamento,
      defeito: req.body.defeito,
      valor: Number(req.body.valor) || 0,
      obs: req.body.obs || "",
      itens: req.body.itens || {},
      status: "Recebido"
    });

    res.json({ msg: "OS criada", os: novaOS });
  } catch (error) {
    res.status(500).json({ msg: "Erro ao criar OS" });
  }
});

app.get("/os", async (req, res) => {
  try {
    const ordens = await OS.find().sort({ data: -1 });
    res.json(ordens);
  } catch (error) {
    res.status(500).json({ msg: "Erro ao buscar OS" });
  }
});

app.put("/os/:id", async (req, res) => {
  try {
    const osAtual = await OS.findById(req.params.id);

    if (!osAtual) {
      return res.status(404).json({ msg: "OS não encontrada" });
    }

    const novoStatus = req.body.status ?? osAtual.status;
    let dataSaida = osAtual.dataSaida || null;

    if (novoStatus === "Pronto" && osAtual.status !== "Pronto") {
      // OS acabou de ficar pronta: grava a data de conclusão
      dataSaida = new Date();
    } else if (novoStatus !== "Pronto") {
      // OS voltou para outro status: limpa a data de saída
      dataSaida = null;
    }

    const os = await OS.findByIdAndUpdate(
      req.params.id,
      {
        cliente: req.body.cliente ?? osAtual.cliente,
        equipamento: req.body.equipamento ?? osAtual.equipamento,
        defeito: req.body.defeito ?? osAtual.defeito,
        valor: req.body.valor !== undefined ? Number(req.body.valor) : osAtual.valor,
        obs: req.body.obs ?? osAtual.obs,
        itens: req.body.itens ?? osAtual.itens,
        status: novoStatus,
        dataSaida
      },
      { new: true }
    );

    res.json(os);
  } catch (error) {
    res.status(500).json({ msg: "Erro ao editar OS" });
  }
});

app.delete("/os/:id", async (req, res) => {
  try {
    await OS.findByIdAndDelete(req.params.id);
    res.json({ msg: "OS excluída com sucesso" });
  } catch (error) {
    res.status(500).json({ msg: "Erro ao excluir OS" });
  }
});

app.post("/financeiro/login", (req, res) => {
  const senha = String(req.body?.senha || "");

  if (senha !== SENHA_FINANCEIRO) {
    return res.status(401).json({ msg: "Senha do financeiro incorreta" });
  }

  tokenFinanceiro = crypto.randomBytes(32).toString("hex");
  res.json({ token: tokenFinanceiro });
});

function protegerFinanceiro(req, res, next) {
  const autorizacao = req.headers.authorization || "";
  const token = autorizacao.startsWith("Bearer ")
    ? autorizacao.slice(7)
    : "";

  if (!tokenFinanceiro || token !== tokenFinanceiro) {
    return res.status(401).json({ msg: "Acesso ao financeiro não autorizado" });
  }

  next();
}

app.get("/financeiro/mes", protegerFinanceiro, async (req, res) => {
  try {
    const agora = new Date();
    const inicioMes = new Date(agora.getFullYear(), agora.getMonth(), 1);
    const fimMes = new Date(agora.getFullYear(), agora.getMonth() + 1, 1);

    const ordens = await OS.find({
      status: "Pronto",
      data: {
        $gte: inicioMes,
        $lt: fimMes
      }
    });

    const total = ordens.reduce((soma, os) => soma + (os.valor || 0), 0);

    res.json({
      mes: agora.getMonth() + 1,
      ano: agora.getFullYear(),
      total,
      quantidade: ordens.length
    });
  } catch (error) {
    res.status(500).json({ msg: "Erro ao carregar financeiro" });
  }
});

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Servidor rodando na porta ${PORT}`);
});