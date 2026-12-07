// Apps Script da lista de interessadas — Curadas para Amar
// -----------------------------------------------------------
// O que isto faz: recebe as inscrições do formulário "Tenho interesse"
// do site e grava numa Planilha Google, que não se perde quando o site
// no Render Free reinicia. Não guarda nenhuma senha aqui.
//
// Como instalar (passo a passo no README.md da pasta de deploy):
// 1. Crie uma Planilha Google (pode ser uma nova, vazia).
// 2. Nela: Extensões > Apps Script. Apague o código que vier e cole este.
// 3. Implantar > Nova implantação > tipo "App da web".
//    - "Executar como": Eu
//    - "Quem tem acesso": Qualquer pessoa
//    - Copie a URL do app da web: ela é o SHEETS_WEBHOOK_URL no Render.
// 4. A primeira gravação cria a aba "Interessadas" com o cabeçalho.

var ABA = 'Interessadas';
var CABECALHO = ['Data', 'Nome', 'WhatsApp', 'E-mail', 'Observações'];

// Garante que a aba existe e tem o cabeçalho. Cria se precisar.
function obterAba() {
  var planilha = SpreadsheetApp.getActiveSpreadsheet();
  var aba = planilha.getSheetByName(ABA);
  if (!aba) {
    aba = planilha.insertSheet(ABA);
  }
  if (aba.getLastRow() === 0) {
    aba.appendRow(CABECALHO);
  }
  return aba;
}

// Recebe uma inscrição do site (POST com JSON).
// O site envia: { name, whatsapp, email, notes }
function doPost(e) {
  try {
    var dados = JSON.parse(e.postData.contents);
    var nome = String(dados.name || '').trim();
    if (nome.length < 2) {
      return responder({ ok: false, error: 'Informe seu nome.' }, 400);
    }
    var aba = obterAba();
    aba.appendRow([
      new Date(), // data e hora da inscrição
      nome,
      String(dados.whatsapp || ''),
      String(dados.email || ''),
      String(dados.notes || ''),
    ]);
    return responder({ ok: true });
  } catch (erro) {
    return responder({ ok: false, error: String(erro) }, 500);
  }
}

// Devolve a lista para o painel do site (GET ?action=list).
// Formato: [{ id, name, whatsapp, email, notes, createdAt }, ...]
function doGet(e) {
  try {
    if ((e.parameter || {}).action !== 'list') {
      return responder({ ok: true, message: 'Apps Script da lista de interessadas — Curadas para Amar' });
    }
    var aba = obterAba();
    var ultimaLinha = aba.getLastRow();
    if (ultimaLinha <= 1) {
      return responder([]);
    }
    // Lê da linha 2 em diante (a linha 1 é o cabeçalho).
    var valores = aba.getRange(2, 1, ultimaLinha - 1, CABECALHO.length).getValues();
    var lista = valores
      .filter(function (linha) { return String(linha[1] || '').trim() !== ''; })
      .map(function (linha, i) {
        return {
          id: 'sheets-' + (i + 2),
          createdAt: linha[0] ? new Date(linha[0]).toISOString() : '',
          name: String(linha[1] || ''),
          whatsapp: String(linha[2] || ''),
          email: String(linha[3] || ''),
          notes: String(linha[4] || ''),
        };
      })
      .reverse(); // as mais recentes primeiro, como no painel
    return responder(lista);
  } catch (erro) {
    return responder({ ok: false, error: String(erro) }, 500);
  }
}

// Resposta JSON (com CORS liberado para o site chamar o script).
function responder(conteudo, status) {
  return ContentService
    .createTextOutput(JSON.stringify(conteudo))
    .setMimeType(ContentService.MimeType.JSON);
}
