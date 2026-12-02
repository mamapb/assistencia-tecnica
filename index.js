
const express = require("express");
const cors = require("cors");
const mongoose = require("mongoose");
const path = require("path");
const crypto = require("crypto");

const app = express();

// ==========================================
// CONFIGURAÇÕES
// ==========================================

const PORT = process.env.PORT || 3000;

const SENHA_FINANCEIRO =
  process.env.FINANCEIRO_SENHA || "25021984";

let tokenFinanceiro = null;

app.use(express.json());
app.use(cors());
app.use(express.static(path.join(__dirname, "public")));

// ==========================================
// CONEXÃO COM MONGODB
// ==========================================

mongoose.connect(
  process.env.MONGO_URI ||
  "mongodb://127.0.0.1:27017/assistencia"
);

mongoose.connection.on("connected", () => {
  console.log("Banco conectado 🚀");
});

mongoose.connection.on("error", (err) => {
  console.error("Erro no banco:", err);
});

// ==========================================
// MODELOS
// ==========================================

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

// Contador para evitar números repetidos de OS
// em cadastros simultâneos.

const ContadorOS = mongoose.model("ContadorOS", {
  _id: String,
  sequencia: Number
});

// ==========================================
// FUNÇÕES AUXILIARES
// ==========================================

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

  if (digitos.length > 11 && digitos.startsWith("55")) {
    digitos = digitos.slice(2);
  }

  return digitos;
}

function validarId(id) {
  return mongoose.isValidObjectId(id);
}

function respostaErro(res, error, mensagem) {
  console.error(mensagem, error);

  return res.status(500).json({
    msg: mensagem
  });
}

// ==========================================
// VERIFICAR CLIENTES DUPLICADOS
// ==========================================

async function buscarDuplicado(nome, telefone, ignorarId) {
  const todos = await Cliente.find();

  const outros = todos.filter(c =>
    !ignorarId || String(c._id) !== String(ignorarId)
  );

  const nomeNormalizado = normalizarNome(nome);
  const telefoneNormalizado = normalizarTelefone(telefone);

  const porNome = outros.find(c =>
    normalizarNome(c.nome) === nomeNormalizado
  );

  if (porNome) {
    return {
      tipo: "nome",
      cliente: porNome
    };
  }

  if (telefoneNormalizado) {
    const porTelefone = outros.find(c =>
      normalizarTelefone(c.telefone) === telefoneNormalizado
    );

    if (porTelefone) {
      return {
        tipo: "telefone",
        cliente: porTelefone
      };
    }
  }

  return null;
}

function respostaDuplicado(res, duplicado) {
  const c = duplicado.cliente;

  const msg = duplicado.tipo === "nome"
    ? `Já existe um cliente chamado "${c.nome}" (${c.telefone || "sem telefone"}).`
    : `Este telefone já está cadastrado para "${c.nome}".`;

  return res.status(409).json({
    msg,
    tipo: duplicado.tipo,
    existente: {
      nome: c.nome,
      telefone: c.telefone
    }
  });
}

// ==========================================
// NUMERAÇÃO AUTOMÁTICA DAS OS
// ==========================================

async function obterProximoNumeroOS() {
  const idContador = "ordens_servico";

  let contador = await ContadorOS.findOneAndUpdate(
    { _id: idContador },
    { $inc: { sequencia: 1 } },
    { new: true }
  );

  if (contador) {
    return contador.sequencia;
  }

  const ultimaOS = await OS.findOne().sort({
    numeroOS: -1
  });

  const ultimoNumero = ultimaOS
    ? Number(ultimaOS.numeroOS) || 1000
    : 1000;

  const proximoNumero = ultimoNumero + 1;

  try {
    await ContadorOS.create({
      _id: idContador,
      sequencia: proximoNumero
    });

    return proximoNumero;

  } catch (error) {
    // Outro cadastro pode ter inicializado o contador
    // simultaneamente. Nesse caso, incrementamos o existente.

    if (error.code === 11000) {
      contador = await ContadorOS.findOneAndUpdate(
        { _id: idContador },
        { $inc: { sequencia: 1 } },
        { new: true }
      );

      if (contador) {
        return contador.sequencia;
      }
    }

    throw error;
  }
}

// ==========================================
// CADASTRAR CLIENTE
// ==========================================

app.post("/clientes", async (req, res) => {
  try {
    const nome = String(req.body?.nome || "").trim();
    const telefone = String(req.body?.telefone || "").trim();

    if (!nome || !telefone) {
      return res.status(400).json({
        msg: "Preencha nome e telefone."
      });
    }

    const duplicado = await buscarDuplicado(nome, telefone);

    if (duplicado) {
      return respostaDuplicado(res, duplicado);
    }

    await Cliente.create({
      nome,
      telefone
    });

    res.json({
      msg: "Cliente cadastrado com sucesso."
    });

  } catch (error) {
    respostaErro(res, error, "Erro ao cadastrar cliente.");
  }
});

// ==========================================
// LISTAR CLIENTES
// ==========================================

app.get("/clientes", async (req, res) => {
  try {
    const clientes = await Cliente.find().sort({
      nome: 1
    });

    res.json(clientes);

  } catch (error) {
    respostaErro(res, error, "Erro ao buscar clientes.");
  }
});

// ==========================================
// EDITAR CLIENTE
// ==========================================

app.put("/clientes/:id", async (req, res) => {
  try {
    if (!validarId(req.params.id)) {
      return res.status(400).json({
        msg: "Cliente inválido."
      });
    }

    const atual = await Cliente.findById(req.params.id);

    if (!atual) {
      return res.status(404).json({
        msg: "Cliente não encontrado."
      });
    }

    const nome = String(req.body?.nome || "").trim();
    const telefone = String(req.body?.telefone || "").trim();

    if (!nome || !telefone) {
      return res.status(400).json({
        msg: "Preencha nome e telefone."
      });
    }

    const duplicado = await buscarDuplicado(
      nome,
      telefone,
      req.params.id
    );

    if (duplicado) {
      return respostaDuplicado(res, duplicado);
    }

    const nomeAntigo = atual.nome;

    atual.nome = nome;
    atual.telefone = telefone;

    await atual.save();

    // Atualiza o nome nas OS antigas para preservar
    // a identificação do cliente e o histórico.

    let osAtualizadas = 0;

    if (nomeAntigo !== nome) {
      const resultado = await OS.updateMany(
        { cliente: nomeAntigo },
        { $set: { cliente: nome } }
      );

      osAtualizadas = resultado.modifiedCount || 0;
    }

    res.json({
      msg: "Cliente atualizado com sucesso.",
      osAtualizadas
    });

  } catch (error) {
    respostaErro(res, error, "Erro ao editar cliente.");
  }
});

// ==========================================
// EXCLUIR CLIENTE
// ==========================================

app.delete("/clientes/:id", async (req, res) => {
  try {
    if (!validarId(req.params.id)) {
      return res.status(400).json({
        msg: "Cliente inválido."
      });
    }

    const cliente = await Cliente.findById(req.params.id);

    if (!cliente) {
      return res.status(404).json({
        msg: "Cliente não encontrado."
      });
    }

    const quantidadeOS = await OS.countDocuments({
      cliente: cliente.nome
    });

    if (quantidadeOS > 0) {
      return res.status(409).json({
        msg: `Este cliente possui ${quantidadeOS} OS registrada(s). Não é possível excluir para preservar o histórico.`
      });
    }

    await Cliente.findByIdAndDelete(req.params.id);

    res.json({
      msg: "Cliente excluído com sucesso."
    });

  } catch (error) {
    respostaErro(res, error, "Erro ao excluir cliente.");
  }
});

// ==========================================
// CRIAR ORDEM DE SERVIÇO
// ==========================================

app.post("/os", async (req, res) => {
  try {
    const cliente = String(req.body?.cliente || "").trim();
    const equipamento = String(req.body?.equipamento || "").trim();
    const defeito = String(req.body?.defeito || "").trim();

    if (!cliente || !equipamento || !defeito) {
      return res.status(400).json({
        msg: "Preencha cliente, equipamento e defeito."
      });
    }

    const numeroOS = await obterProximoNumeroOS();

    const novaOS = await OS.create({
      numeroOS,

      cliente,
      equipamento,
      defeito,

      valor: Number(req.body.valor) || 0,
      obs: req.body.obs || "",
      itens: req.body.itens || {},

      status: "Recebido",

      // Data de entrada registrada pelo servidor.
      data: new Date(),

      // Ainda não existe data de saída.
      dataSaida: null
    });

    res.json({
      msg: "OS criada com sucesso.",
      os: novaOS
    });

  } catch (error) {
    respostaErro(res, error, "Erro ao criar OS.");
  }
});

// ==========================================
// LISTAR ORDENS DE SERVIÇO
// ==========================================

app.get("/os", async (req, res) => {
  try {
    const ordens = await OS.find().sort({
      data: -1
    });

    res.json(ordens);

  } catch (error) {
    respostaErro(res, error, "Erro ao buscar OS.");
  }
});

// ==========================================
// EDITAR OS E ALTERAR STATUS
// ==========================================

app.put("/os/:id", async (req, res) => {
  try {
    if (!validarId(req.params.id)) {
      return res.status(400).json({
        msg: "OS inválida."
      });
    }

    const osAtual = await OS.findById(req.params.id);

    if (!osAtual) {
      return res.status(404).json({
        msg: "OS não encontrada."
      });
    }

    const statusPermitidos = [
      "Recebido",
      "Em reparo",
      "Pronto"
    ];

    const novoStatus = req.body.status ?? osAtual.status;

    if (!statusPermitidos.includes(novoStatus)) {
      return res.status(400).json({
        msg: "Status inválido."
      });
    }

    // IMPORTANTE:
    // Nunca alteramos osAtual.data.
    // Assim a data original de entrada é preservada.

    let dataSaida = osAtual.dataSaida || null;

    if (
      novoStatus === "Pronto" &&
      osAtual.status !== "Pronto"
    ) {
      // Registra a data exata em que a OS ficou pronta.
      dataSaida = new Date();

    } else if (novoStatus !== "Pronto") {
      // Voltou para reparo ou recebido.
      // Uma nova conclusão terá uma nova data de saída.
      dataSaida = null;
    }

    const dadosAtualizados = {
      cliente: req.body.cliente ?? osAtual.cliente,

      equipamento:
        req.body.equipamento ?? osAtual.equipamento,

      defeito:
        req.body.defeito ?? osAtual.defeito,

      valor:
        req.body.valor !== undefined
          ? Number(req.body.valor) || 0
          : osAtual.valor,

      obs: req.body.obs ?? osAtual.obs,

      itens: req.body.itens ?? osAtual.itens,

      status: novoStatus,

      dataSaida
    };

    const os = await OS.findByIdAndUpdate(
      req.params.id,
      { $set: dadosAtualizados },
      {
        new: true,
        runValidators: true
      }
    );

    res.json(os);

  } catch (error) {
    respostaErro(res, error, "Erro ao editar OS.");
  }
});

// ==========================================
// EXCLUIR OS
// ==========================================

app.delete("/os/:id", async (req, res) => {
  try {
    if (!validarId(req.params.id)) {
      return res.status(400).json({
        msg: "OS inválida."
      });
    }

    const removida = await OS.findByIdAndDelete(
      req.params.id
    );

    if (!removida) {
      return res.status(404).json({
        msg: "OS não encontrada."
      });
    }

    res.json({
      msg: "OS excluída com sucesso."
    });

  } catch (error) {
    respostaErro(res, error, "Erro ao excluir OS.");
  }
});

// ==========================================
// LOGIN DO FINANCEIRO
// ==========================================

app.post("/financeiro/login", (req, res) => {
  const senha = String(req.body?.senha || "");

  if (senha !== SENHA_FINANCEIRO) {
    return res.status(401).json({
      msg: "Senha do financeiro incorreta."
    });
  }

  tokenFinanceiro = crypto.randomBytes(32).toString("hex");

  res.json({
    token: tokenFinanceiro
  });
});

// ==========================================
// PROTEÇÃO DO FINANCEIRO
// ==========================================

function protegerFinanceiro(req, res, next) {
  const autorizacao = req.headers.authorization || "";

  const token = autorizacao.startsWith("Bearer ")
    ? autorizacao.slice(7)
    : "";

  if (!tokenFinanceiro || token !== tokenFinanceiro) {
    return res.status(401).json({
      msg: "Acesso ao financeiro não autorizado."
    });
  }

  next();
}

// ==========================================
// FINANCEIRO MENSAL
// ==========================================

app.get(
  "/financeiro/mes",
  protegerFinanceiro,
  async (req, res) => {
    try {
      const agora = new Date();

      const inicioMes = new Date(
        agora.getFullYear(),
        agora.getMonth(),
        1
      );

      const fimMes = new Date(
        agora.getFullYear(),
        agora.getMonth() + 1,
        1
      );

      // Agora considera o mês em que o serviço
      // foi concluído, e não o mês de entrada.

      const ordens = await OS.find({
        status: "Pronto",

        dataSaida: {
          $gte: inicioMes,
          $lt: fimMes
        }
      });

      const total = ordens.reduce(
        (soma, os) => soma + (Number(os.valor) || 0),
        0
      );

      res.json({
        mes: agora.getMonth() + 1,
        ano: agora.getFullYear(),
        total,
        quantidade: ordens.length
      });

    } catch (error) {
      respostaErro(
        res,
        error,
        "Erro ao carregar financeiro."
      );
    }
  }
);

// ==========================================
// PÁGINA INICIAL
// ==========================================

app.get("/", (req, res) => {
  res.sendFile(
    path.join(__dirname, "public", "index.html")
  );
});

// ==========================================
// INICIAR SERVIDOR
// ==========================================

app.listen(PORT, () => {
  console.log(`Servidor rodando na porta ${PORT} 🚀`);
});
