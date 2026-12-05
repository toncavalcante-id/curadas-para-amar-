# Curadas para Amar — site + painel (versão para deploy)

Versão standalone e deployável do site do projeto **Curadas para Amar**
(encontro de mulheres, de nível nacional — sem menções a paróquia ou cidade
nos textos), pronta para hospedar e apontar o domínio
**curadasparaamar.com** (registrado na GoDaddy, 3 anos, expiração dez/2029).

Reproduz a versão final do Muse (`curadas-para-amar-final`), mas como um app
próprio: **site público + painel com login e contas**, com banco de dados.

> **O que já funciona:** carrossel estilo Globo Esporte, Sobre, Encontro 2027,
> Conteúdos, Galeria, Lojinha, formulário **“Tenho interesse”** que salva a
> lista de interessadas, e painel com login, contas admin/editor e edição de
> textos, fotos, conteúdos e produtos.
>
> **O que fica para depois (de propósito):** pagamento via Mercado Pago
> (inscrições e vendas). A lojinha mostra “Preço em definição” enquanto os
> preços não forem cadastrados, e o encontro de 2027 ainda não tem local,
> data e valor — o site mostra só “Em breve, maiores informações sobre o
> Curadas para Amar 2027”.

## Conteúdo já incluído (real, do projeto)

- **11 fotos reais** do 3º Encontro em `public/images/` (otimizadas, ~2,1 MB
  no total): carrossel com 4 slides, foto do encontro, galeria com 5 fotos
  e foto da lojinha. Os nomes dos arquivos seguem o conteúdo
  (`altar-crucifixo.jpg`, `pregadora-frente.jpg`, `igreja-cheia.jpg`…).
- **3 conteúdos** (reflexão, formação e notícia da próxima edição),
  **4 produtos** da lojinha (preços em definição) e os textos do site —
  tudo em `data/seed.json`, que alimenta o banco na primeira execução.
- Última edição registrada sem preço: 3º Encontro, 28/11/2026, pregadora
  Ziza Fernandes, tema “O Teu Amor me trouxe de volta”.

## Estrutura

```
.
├── server.mjs            # servidor HTTP (zero dependências, Node 20+)
├── db.mjs                # SQLite (node:sqlite) com fallback para arquivo JSON
├── data/
│   └── seed.json         # conteúdo inicial (textos, fotos, conteúdos, produtos)
│   └── curadas.db        # criado na 1ª execução (não vai para o git)
├── public/
│   ├── index.html        # site público
│   ├── app.js            # carrossel, conteúdos, galeria, formulário de interesse
│   ├── styles.css
│   ├── admin.html        # painel (login + abas)
│   ├── admin.js / admin.css
│   ├── images/           # 11 fotos reais + logo.svg (placeholder, ver abaixo)
│   ├── uploads/          # fotos enviadas pelo painel (não vai para o git)
│   └── favicon.svg
├── render.yaml           # deploy no Render (1 clique)
├── Dockerfile            # deploy em VPS / qualquer host Docker
├── .env.example
└── README.md
```

**Tecnologia:** Node.js puro, sem nenhuma dependência npm (nada para
instalar, nada para compilar). Banco SQLite em arquivo único; se o Node não
tiver `node:sqlite` (Node < 22.5), o app usa automaticamente um arquivo JSON
com a mesma interface. Senhas com PBKDF2, sessões de 7 dias.

## Rodar localmente

```bash
node --version   # precisa de Node 20+ (recomendado: 22 ou 24)
node server.mjs  # abre http://localhost:3000
```

- Site: http://localhost:3000
- Painel: http://localhost:3000/admin.html
- Para outra porta: `PORT=8080 node server.mjs`
- Opcional: copie `.env.example` para `.env` e ajuste.

## Primeiro acesso ao painel

1. Abra `/admin.html`. Como ainda não existe nenhuma conta, aparece o
   formulário **“Criar a conta administradora”**.
2. Crie a conta (usuário + senha de ao menos 8 caracteres). **Essa é a
   conta do Wellington** — guarde bem.
3. Depois, só essa conta vê a aba **“Contas de acesso”** e pode criar contas
   para a equipe:
   - **Administrador:** pode tudo, inclusive criar outros administradores.
   - **Editor:** edita site, conteúdos, fotos, produtos e vê a lista de
     interessadas — mas **não** gerencia contas.
4. Não existe cadastro público: ninguém consegue criar conta sozinho.
   Quem sair da equipe pode ter a conta desativada ou excluída na mesma aba.
   Cada pessoa troca a própria senha em **“Minha conta”**.

> O botão do painel **não aparece** para o público. No site há apenas um
> link discreto “Área da equipe” no rodapé, que leva ao login.

## Deploy — opção recomendada (gratuita): Render

1. Suba esta pasta para um repositório Git (GitHub ou GitLab).
2. Em https://render.com → **New + → Web Service** → conecte o repositório.
3. **Runtime:** Node · **Build Command:** *(vazio)* · **Start Command:**
   `node server.mjs` · **Instance Type:** Free.
4. Em *Environment*, defina `NODE_VERSION=24`.
5. O arquivo `render.yaml` já deixa esses dados prontos (deploy via Blueprint).

**Atenção — plano gratuito do Render:** o disco é **efêmero**. Se o
serviço reiniciar ou dormir, o banco SQLite e as fotos enviadas pelo painel
são apagados. Para produção definitiva, use um dos caminhos abaixo:

- **Render com disco persistente** (plano pago, ~US$ 7/mês): adicione um
  *Persistent Disk* montado em `/app/data` e outro em
  `/app/public/uploads` — nada muda no código.
- **Railway / Fly.io:** mesmo app, com volume persistente para `data/` e
  `public/uploads/`.
- **VPS com Docker:** `docker build -t curadas . && docker run -d -p 3000:3000 -v curadas-data:/app/data -v curadas-uploads:/app/public/uploads curadas`
- **Banco em Postgres (quando o projeto crescer):** a camada de dados está
  isolada em `db.mjs`; a troca por Postgres é um trabalho pontual, não uma
  reescrita. Enquanto isso, faça backup regular do arquivo `data/curadas.db`.

## Deploy — o que NÃO funciona

- **Vercel / Netlify (planos gratuitos):** são hospedagem de sites estáticos
  e funções serverless — não mantêm um servidor Node sempre no ar nem um
  arquivo SQLite persistente. Para usar Vercel seria preciso trocar o banco
  por um Postgres externo (ex.: Neon, gratuito) e adaptar `db.mjs`.
  Não recomendado como primeiro passo.
- **Hospedagem compartilhada da GoDaddy (cPanel):** é hospedagem PHP, **não
  roda este app Node**. O domínio continua na GoDaddy sem problema — o que
  muda é só o DNS (abaixo). Se quiser usar a GoDaddy mesmo assim, só dá para
  hospedar lá a versão **estática** (site sem painel e sem lista salva),
  que não é esta versão.

## Apontar o domínio (DNS na GoDaddy)

Depois do deploy no Render (ou Railway/Fly/VPS), com o endereço público do
app em mãos (ex.: `curadas-para-amar.onrender.com`):

1. Acesse https://godaddy.com → **Meus produtos → Domínios →
   curadasparaamar.com → DNS**.
2. **Domínio raiz (`@`):** o Render não aceita IP fixo no plano gratuito.
   Use o redirecionamento da própria GoDaddy: em **Encaminhamento**,
   encaminhe `curadasparaamar.com` para `https://www.curadasparaamar.com`
   (redirecionamento 301, permanente).
3. **Subdomínio `www`:** crie/edite o registro **CNAME** com host `www`
   apontando para o endereço do app (ex.: `curadas-para-amar.onrender.com`).
4. **TTL:** 600 segundos (ou o padrão). Propagação: de minutos a algumas
   horas.
5. No Render, em **Settings → Custom Domain**, adicione
   `www.curadasparaamar.com` (e `curadasparaamar.com`, se o Render
   permitir) e aguarde a emissão do certificado HTTPS (automática e gratuita).

> Enquanto o DNS não propaga, o site já funciona no endereço do Render.
> Teste tudo por lá antes de divulgar o domínio.

## Variáveis de ambiente

| Variável | Padrão | Descrição |
|---|---|---|
| `PORT` | `3000` | Porta do servidor (a hospedagem define sozinha) |
| `DB_PATH` | `data/curadas.db` | Caminho do banco SQLite |
| `COOKIE_SECURE` | — | `1` quando atrás de HTTPS com proxy |

## Rotas e API (resumo)

- `GET /` — site público · `GET /admin.html` — painel
- `GET /api/site` — textos, galeria, conteúdos e produtos (público)
- `POST /api/interests` — registra um nome na lista de interessadas
  (nome, WhatsApp, e-mail, observações)
- `POST /api/auth/setup` — cria a 1ª conta admin (só sem nenhuma conta)
- `POST /api/auth/login` · `POST /api/auth/logout` · `GET /api/auth/me`
- `/api/admin/*` — resumo, interessadas (+ CSV), conteúdos, produtos,
  galeria (+ upload em base64), textos, contas (só admin) — tudo com login

## Logo original

A logo do projeto é a foto de perfil do Instagram (@curadasparaamar_sn).
O arquivo `public/images/logo.svg` é um **placeholder** recriado (círculo
vinho + rosa + “Curadas para Amar”). Para usar a logo original:

1. Peça o arquivo original da logo (de preferência em PNG/SVG, fundo
   transparente ou vinho) e salve como `public/images/logo.png`.
2. Em `public/index.html` e `public/admin.html`, troque
   `src="/images/logo.svg"` por `src="/images/logo.png"`.
3. Faça o mesmo no rodapé e no `favicon.svg`, se quiser.

## Pagamento (próxima etapa — não implementado aqui)

O checkout do Mercado Pago (Pix e cartão, com repasse/comissão a combinar)
**não** está neste app, de propósito: a decisão era publicar primeiro e
tratar os pagamentos depois. Quando chegar a hora, o ponto de integração é
a lojinha (`products.priceCents`, hoje `null` = “em definição”) e a seção
de interesse — que vira inscrição paga. A conta do Mercado Pago deve ser
criada no nome de quem vai receber (projeto/paróquia), não no CPF pessoal.

## Backup

Copie regularmente estes dois itens da hospedagem:

- `data/curadas.db` — todo o conteúdo, textos, contas e lista de interessadas
- `public/uploads/` — fotos enviadas pelo painel

## Checklist para colocar no ar

- [ ] Subir o código para GitHub/GitLab
- [ ] Criar o Web Service no Render (ou Railway/Fly/VPS)
- [ ] Testar site e painel no endereço provisório
- [ ] Criar a conta administradora no painel
- [ ] Substituir `logo.svg` pela logo original (opcional, mas recomendado)
- [ ] Apontar o DNS na GoDaddy (CNAME `www` + encaminhamento da raiz)
- [ ] Ativar o domínio personalizado no Render e confirmar o HTTPS
- [ ] Divulgar o link do site
