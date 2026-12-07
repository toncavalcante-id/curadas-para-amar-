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

## Banco persistente gratuito — Neon (Postgres), sem pagar disco no Render (US$ 0)

No plano Free do Render o disco é efêmero: a cada reinício o banco SQLite
some e, com ele, a conta do painel, a lista de interessadas e todas as
edições feitas no painel. Esta versão resolve isso **sem pagar nada**, com
o **Neon** (Postgres gratuito, sem cartão):

- **O painel todo fica persistente**: conteúdos, produtos, textos do site,
  contas, interessadas e as legendas/categorias das fotos passam a viver
  no Neon e **sobrevivem a reinícios e deploys**. O Neon não pausa o
  projeto por inatividade (diferente do Supabase gratuito, que pausa após
  7 dias sem uso): o banco só "dorme" e acorda sozinho na próxima consulta.
- **Login do painel por variável de ambiente (`PANEL_USERS`)** — continua
  funcionando por cima do Neon, com prioridade: as contas ficam na
  configuração do Render, não no banco. Só quem tem acesso ao Render
  cria, troca ou remove contas (no caso, o Tom). As senhas ficam só nessa
  variável (segredo do Render, nunca no repositório) e o servidor as
  transforma em hash em memória ao subir — **nenhuma senha vai para
  planilha, e-mail ou chat**. Sem `PANEL_USERS`, valem as contas criadas
  no painel e guardadas no Neon (também persistentes).
- **Interessadas no Google Planilhas (`SHEETS_WEBHOOK_URL`)** — opcional,
  continua funcionando: se a variável estiver definida, o formulário
  “Tenho interesse” grava na planilha em vez do banco. Sem ela, a lista
  vive no Neon (também persistente). A planilha não some nunca e pode ser
  compartilhada com a equipe.

> **Limitação honesta desta versão gratuita:** as **fotos novas** não
> entram pelo painel. O upload de foto pelo painel foi **desativado** de
> propósito: o arquivo iria para `public/uploads`, no disco efêmero do
> Render Free, e se perderia no reinício — o Neon guarda só os dados
> (textos, registros, legendas). **Fotos novas entram pelo GitHub/Muse**
> (ver “Fotos novas” abaixo). O que já está no GitHub/`seed.json` está
> seguro, e editar a **legenda, a categoria e os textos do carrossel**
> das fotos que já existem continua funcionando no painel, porque isso é
> dado no banco Neon e persiste. Próximo passo, se um dia quiser subir
> foto pelo painel: Neon Object Storage ou Cloudinary gratuito.

### Passo a passo — 1) Criar o banco gratuito no Neon

1. Acesse https://neon.com e crie uma conta gratuita (**não pede cartão**).
   Pode entrar com a conta do Google ou do GitHub.
2. Clique em **Create project** (ou **New Project**). Dê um nome ao
   projeto, por exemplo `curadas-para-amar`, e deixe a região padrão
   (a mais próxima, ex.: US East). O banco já vem criado com o nome
   `neondb` — não precisa criar outro.
3. Na tela do projeto, clique em **Connect** (ou **Dashboard → Connect**).
   Escolha **Node.js** (ou deixe o padrão) e copie a **connection string**
   — ela tem este formato (com a sua senha, gerada pelo Neon):
   `postgresql://neondb_owner:SUA-SENHA@ep-xxxx.us-east-2.aws.neon.tech/neondb?sslmode=require`
4. **Guarde essa string como segredo**: ela tem a senha do banco. Nunca
   cole ela no GitHub, no chat ou no código — só no Render (passo 3).

### Passo a passo — 2) Colar a DATABASE_URL no Render e redeployar

No Render, no serviço `curadas-para-amar--1`, vá em **Environment** e
adicione a variável:

- **Key:** `DATABASE_URL`
- **Value:** a connection string copiada do Neon (a linha inteira, com
  `?sslmode=require` no final).

Depois de salvar, o Render pede para **redeployar** — confirme e aguarde
o status **Live**. Na primeira subida com o Neon, o servidor cria as
tabelas sozinho e carrega o conteúdo inicial do `seed.json` (textos,
fotos, conteúdos e produtos). Nas subidas seguintes ele **não** reaplica
o seed — o que foi editado no painel continua lá.

### Passo a passo — 3) Verificar que os dados sobrevivem a um redeploy

1. Abra `/admin.html` e entre com uma das contas da `PANEL_USERS`
   (ou crie a conta administradora, se não usar a variável).
2. Faça uma edição de teste no painel — por exemplo, mude a legenda de
   uma foto da galeria ou o texto de um conteúdo — e salve.
3. No Render, em **Manual Deploy → Deploy latest commit** (ou suba
   qualquer alteração pequena no GitHub), aguarde o novo deploy ficar
   **Live** e abra o site de novo: a edição de teste tem que continuar
   lá. Se continuar, o Neon está funcionando.
4. Se `/api/health` mostrar `"db":"postgres"`, o app está falando com o
   Neon. Se mostrar `"db":"sqlite"`, a `DATABASE_URL` não chegou ao
   Render — revise a variável (e confira o log do deploy).

### Passo a passo — 4) Planilha Google + Apps Script (opcional)

Só se quiser manter a lista de interessadas também no Google Planilhas
além do Neon (ou em vez dele). Sem isso, a lista já fica persistente
no Neon.

1. Crie uma **Planilha Google** nova (pode ser vazia, numa conta do Google
   do projeto). Guarde o link dela — é o `SHEETS_URL`.
2. Na planilha: **Extensões → Apps Script**. Apague o código que vier e
   cole o conteúdo de `apps-script/Code.gs` desta pasta.
3. Clique em **Implantar → Nova implantação → tipo “App da web”**:
   - **“Executar como”:** Eu
   - **“Quem tem acesso”:** Qualquer pessoa
   - **Implantar** e autorize com a conta do Google.
4. Copie a **URL do app da web** (termina em `/exec`) — é o
   `SHEETS_WEBHOOK_URL`.
5. Teste: a aba **“Interessadas”** é criada sozinha na primeira inscrição,
   com o cabeçalho `Data | Nome | WhatsApp | E-mail | Observações`.

> Se depois quiser trocar a planilha, basta implantar de novo e trocar a
> URL no Render. Para excluir alguém da lista, apague a linha direto na
> planilha (o botão “Excluir” do painel não apaga na planilha).

### Passo a passo — 5) Contas no Render (variável PANEL_USERS)

No Render, no serviço `curadas-para-amar--1`, vá em **Environment** e
adicione a variável:

- **Key:** `PANEL_USERS`
- **Value:** uma lista JSON, **em uma linha só**, com as 3 contas, por exemplo:

```json
[{"username":"tom","password":"troque-esta-senha-1","role":"admin","name":"Tom"},{"username":"maria","password":"troque-esta-senha-2","role":"editor","name":"Maria"},{"username":"joana","password":"troque-esta-senha-3","role":"editor","name":"Joana"}]
```

Regras do formato (o servidor recusa a variável inteira se alguma falhar):

- `username`: só letras minúsculas, números, ponto ou traço (mín. 3
  caracteres). Não use espaços nem acentos.
- `password`: mínimo de **8 caracteres**. **Evite vírgula e aspas duplas**
  dentro da senha, para não quebrar o JSON. Letras, números e caracteres
  como `! @ # $ %` estão liberados.
- `role`: `"admin"` (pode tudo, inclusive gerenciar contas) ou `"editor"`
  (edita o site e vê as interessadas, mas não gerencia contas).
- `name`: nome de exibição no painel (opcional; sem ele, usa o usuário).
- Troque os `troque-esta-senha-1/2/3` do exemplo por **senhas fortes e diferentes** para cada
  pessoa. Não use o exemplo como senha, nem a mesma senha para as 3 contas.

Depois de salvar a variável, o Render pede para **redeployar** — confirme e
aguarde o status **Live**.

Para **criar, trocar ou remover** uma conta depois: edite a variável
`PANEL_USERS` no Render e redeploye. **Só quem tem acesso ao Render
consegue fazer isso** — ninguém cria conta pelo painel quando a variável
está definida (o formulário “Criar conta” fica desativado e o botão
“Criar a conta administradora” não aparece).

### Passo a passo — 6) Ligar a planilha no Render (só se usar a planilha)

Ainda em **Environment**, no mesmo serviço, adicione:

| Key | Value |
|---|---|
| `SHEETS_WEBHOOK_URL` | a URL do app da web do Apps Script (termina em `/exec`) |
| `SHEETS_URL` | o link da Planilha Google (para o painel mostrar “Abrir a planilha”) |

Salve e aguarde o redeploy ficar **Live**.

### Passo a passo — 7) Testar

1. Abra o site e envie um “Tenho interesse” de teste — a linha tem que
   aparecer na aba **“Interessadas”** do painel (e na planilha, se ela
   estiver ligada).
2. Abra `/admin.html` e entre com uma das contas da `PANEL_USERS`.
3. No painel, a aba **Contas de acesso** mostra as 3 contas (sem o
   formulário de criar, porque as contas são gerenciadas na variável).
4. Se o formulário der erro, confira a `DATABASE_URL` no Render e o log
   do deploy (veja o passo 3, “Verificar que os dados sobrevivem”).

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
- **Topo transparente:** no topo da página o header é transparente e fica
  por cima da foto do carrossel (logo e menu em branco, com sombra para
  leitura); ao rolar para além do carrossel ele volta ao fundo claro
  (`rgba(253,246,241,.96)`, menu em vinho). A troca é feita pela classe
  `scrolled` no header (`public/app.js`, função `updateHeader()`); com o
  menu móvel aberto o header também fica sólido (classe `menu-open`).

## Estrutura

```
.
├── server.mjs            # servidor HTTP (Node 20+)
├── db.mjs                # SQLite (node:sqlite) com fallback para arquivo JSON
├── pg-store.mjs          # Postgres (Neon) — usado quando DATABASE_URL está definida
├── data/
│   └── seed.json         # conteúdo inicial (textos, fotos, conteúdos, produtos)
│   └── curadas.db        # criado na 1ª execução sem Neon (não vai para o git)
├── public/
│   ├── index.html        # site público
│   ├── app.js            # carrossel, conteúdos, galeria, formulário de interesse
│   ├── styles.css
│   ├── admin.html        # painel (login + abas)
│   ├── admin.js / admin.css
│   ├── images/           # 11 fotos reais + logo.svg (placeholder, ver abaixo)
│   └── favicon.svg
├── render.yaml           # deploy no Render (1 clique) — plano Free, sem disco pago
├── apps-script/
│   └── Code.gs           # Apps Script: grava as interessadas no Google Planilhas (opcional)
├── Dockerfile            # deploy em VPS / qualquer host Docker
├── .env.example
└── README.md
```

**Tecnologia:** Node.js + pacote `pg` (cliente Postgres, única dependência
npm — `npm ci --omit=dev` no deploy). Banco principal: **Neon (Postgres
gratuito)** quando `DATABASE_URL` está definida; sem ela, SQLite em arquivo
único; se o Node não tiver `node:sqlite` (Node < 22.5), o app usa
automaticamente um arquivo JSON com a mesma interface. Senhas com PBKDF2,
sessões de 7 dias.

## Fotos novas — pelo GitHub/Muse (upload pelo painel desativado)

O botão de enviar foto foi retirado do painel de propósito: no plano
gratuito do Render o arquivo iria para `public/uploads`, no disco
efêmero, e se perderia no reinício. Para incluir uma foto nova:

1. Envie o arquivo da foto (JPG, PNG ou WebP) para o Muse ou suba
   direto no GitHub, na pasta `public/images/` (ex.:
   `public/images/encontro-2027.jpg`).
2. Adicione uma entrada na galeria em `data/seed.json`, com `image` em
   `/images/encontro-2027.jpg`, `caption`, `category` (`galeria`,
   `encontro`, `destaque` ou `loja`), `isCarousel` (`true` se for para
   o carrossel da home) e `sortOrder`.
3. Suba para o GitHub e aguarde o deploy no Render: a foto aparece no
   site e no painel. **Troca de foto do carrossel é só deploy:** a cada
   startup o servidor sincroniza só o campo `image` dos slides (pelo
   `assetKey`) do `seed.json` para o banco — não precisa ir no painel, e
   as legendas e textos editados no painel não se perdem.
4. Depois disso, a **legenda, a categoria e os textos do carrossel**
   dessa foto podem ser editados no painel (aba Galeria → Editar), porque
   essas informações ficam no banco Neon e persistem.

> Se um dia quiser subir foto direto pelo painel, será preciso um
> armazenamento externo de arquivos (Neon Object Storage ou Cloudinary
> gratuito) — o Neon guarda só os dados, não os arquivos.

**Padrão para mandar uma foto nova:** quando for enviar uma foto ao Muse
(ou subir no GitHub), diga sempre estes 4 pontos — assim não fica dúvida
de onde ela vai:

1. **Arquivo:** o nome do arquivo, ex.: `encontro-2027.jpg`
2. **Onde vai:** carrossel da home, galeria, encontro ou lojinha
3. **Legenda:** o texto curto que aparece embaixo da foto
4. **Se for carrossel:** título do slide, texto curto e etiqueta
   (ex.: “Encontro anual”)

Exemplo: “Foto `oracao-2027.jpg`, vai para a **galeria**, legenda
‘Mulheres em oração’.” Ou: “Foto `abraco-2027.jpg`, vai para o
**carrossel**, legenda ‘Abraço diante do altar’, título ‘Uma comunidade
que reza’, texto ‘Mulheres reunidas…’, etiqueta ‘Comunidade’.”

### Padrão de foto do carrossel (para passar à equipe)

1. Foto sempre **horizontal, 16:9** — nunca vertical.
2. Tamanho mínimo **1600 x 900 px**; ideal **1920 x 1080 px**.
3. O assunto principal (pessoa, crucifixo, telão) tem que estar **no centro** da foto.
4. Deixe **folga em cima**: os primeiros 15% da foto ficam atrás do menu transparente.
5. Deixe **folga embaixo**: os últimos 30% da foto ficam atrás do título e do texto do slide.
6. Nada importante nas bordas laterais: no celular, as laterais são cortadas.
7. Evite texto pequeno na foto: o título do slide já vai por cima dela.

**Foco por slide (código, `public/styles.css` + `public/app.js`):** cada
slide tem uma classe `slide-1` a `slide-4` e um `object-position` próprio
— slide 1 em `center 30%`, slide 2 em `center 10%` (folga no topo para
o crucifixo), slides 3 e 4 em `center 20%`; no celular o slide 3 usa
`80% 20%` para a pregadora, que está na borda direita, não sumir. Ao
trocar uma foto, confira se o assunto dela continua no centro com
esses focos — se não, ajuste o recorte, não o código.

**Celular (2026-12-07):** abaixo do carrossel os 4 cartões viram
bolinhas de navegação — os cartões repetem etiqueta + título do slide,
então nada se perde. A legenda fica mais compacta (folga lateral de
64px, para o título não passar por baixo das setas, que ficam menores)
e os slides 2 e 3 usam um recorte vertical próprio
(`carrossel-2-telao-crucifixo-mobile.jpg`, só o crucifixo, sem o texto
do telão que ficava por baixo do texto do slide; e
`carrossel-3-pregadora-costas-mobile.jpg`, com a pregadora no centro),
servido via `<picture>` em `app.js` (`MOBILE_IMAGES`). No computador
nada disso muda: cartões e fotos 16:9 continuam.

**Cache do navegador:** `server.mjs` serve `.css` e `.js` com
`no-cache` (antes era `max-age=86400`, e o celular do Tom ficou com o
CSS antigo em cache — foi isso que fez o topo parecer branco e a
Foto 3 aparecer cortada no centro, mesmo com o deploy novo no ar).
`index.html` também referencia os arquivos com `?v=3`; ao mudar
CSS/JS de novo, suba esse número para forçar o celular a buscar o
arquivo novo.

## Rodar localmente

```bash
node --version   # precisa de Node 20+ (recomendado: 22 ou 24)
npm ci --omit=dev # instala o pacote pg (única dependência)
node server.mjs  # abre http://localhost:3000
```

- Site: http://localhost:3000
- Painel: http://localhost:3000/admin.html
- Para outra porta: `PORT=8080 node server.mjs`
- Opcional: copie `.env.example` para `.env` e ajuste. Para testar
  localmente contra o Neon, coloque a `DATABASE_URL` no `.env` — sem
  ela, o app usa o SQLite local (o comportamento antigo).

## Primeiro acesso ao painel

**Com a variável `PANEL_USERS` definida (modo gratuito):** não aparece o
formulário “Criar a conta administradora” — entre direto com uma das contas
da variável. Se nenhuma conta funcionar, revise a variável no Render
(um erro de JSON invalida todas as contas; o log do Render mostra
`[auth] PANEL_USERS inválido`).

**Sem a variável `PANEL_USERS` (contas no banco):**

1. Abra `/admin.html`. Como ainda não existe nenhuma conta, aparece o
   formulário **“Criar a conta administradora”**.
2. Crie a conta (usuário + senha de ao menos 8 caracteres). **Essa é a
   conta do Wellington** — guarde bem. Com o Neon, essa conta fica
   guardada no banco e sobrevive a reinícios; sem Neon, ela se perde
   no reinício do plano Free (banco local efêmero).
3. Depois, só essa conta vê a aba **“Contas de acesso”** e pode criar contas
   para a equipe:
   - **Administrador:** pode tudo, inclusive criar outros administradores.
   - **Editor:** edita site, conteúdos, produtos e as legendas das fotos,
     e vê a lista de interessadas — mas **não** gerencia contas.
4. Não existe cadastro público: ninguém consegue criar conta sozinho.
   Quem sair da equipe pode ter a conta desativada ou excluída na mesma aba.
   Cada pessoa troca a própria senha em **“Minha conta”**.

> O botão do painel **não aparece** para o público. No site há apenas um
> link discreto “Área da equipe” no rodapé, que leva ao login.

## Deploy — opção recomendada (gratuita): Render

1. Suba esta pasta para um repositório Git (GitHub ou GitLab).
2. Em https://render.com → **New + → Web Service** → conecte o repositório.
3. **Runtime:** Node · **Build Command:** `npm ci --omit=dev` ·
   **Start Command:** `node server.mjs` · **Instance Type:** Free.
4. Em *Environment*, defina `NODE_VERSION=24` e a `DATABASE_URL` do Neon,
   mais as variáveis opcionais `PANEL_USERS`, `SHEETS_WEBHOOK_URL` e
   `SHEETS_URL` — passo a passo na seção “Banco persistente gratuito —
   Neon” no topo deste README.
5. O arquivo `render.yaml` já deixa esses dados prontos (deploy via Blueprint).

**Atenção — plano gratuito do Render:** o disco é **efêmero**. Com o
Neon, isso não apaga mais os dados do painel (eles vivem no Neon). O
que continua efêmero são só os **arquivos enviados** (`public/uploads`,
que o painel nem usa mais para foto nova — ver “Fotos novas” acima).
Para produção definitiva com disco próprio, use um dos caminhos abaixo:

- **Render com disco persistente** (plano pago, ~US$ 7,25/mês): plano
  Starter (US$ 7/mês) + disco 1 GB (US$ 0,25/mês) montado em **`/data`**
  (nunca em `/app/data`, que esconderia o `seed.json`) e variável
  `DB_PATH=/data/curadas.db` — aí até os arquivos sobreviveriam. Com o
  Neon, esse gasto só faria sentido se um dia quiser upload de foto
  pelo painel sem storage externo.
- **Railway / Fly.io:** mesmo app, com volume persistente para `data/`.
- **VPS com Docker:** `docker build -t curadas . && docker run -d -p 3000:3000 curadas`
  (com o Neon, não precisa de volume para o banco).

## Deploy — o que NÃO funciona

- **Vercel / Netlify (planos gratuitos):** são hospedagem de sites estáticos
  e funções serverless — não mantêm um servidor Node sempre no ar. O banco
  já é externo (Neon), mas o app foi feito para um servidor Node contínuo.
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
| `DATABASE_URL` | — | String de conexão do Neon (Postgres). Com ela, o painel todo fica persistente; sem ela, vale o SQLite local efêmero. |
| `DB_PATH` | `data/curadas.db` | Caminho do banco SQLite (só sem `DATABASE_URL`) |
| `COOKIE_SECURE` | — | `1` quando atrás de HTTPS com proxy |
| `PANEL_USERS` | — | Lista JSON com as contas do painel (login por variável de ambiente, grátis e persistente). Ver “Banco persistente gratuito — Neon” no topo. |
| `SHEETS_WEBHOOK_URL` | — | URL do app da web do Apps Script; sem ela, as interessadas ficam no banco (Neon ou local). |
| `SHEETS_URL` | — | Link da Planilha Google, para o painel mostrar “Abrir a planilha”. |

## Rotas e API (resumo)

- `GET /` — site público · `GET /admin.html` — painel
- `GET /api/site` — textos, galeria, conteúdos e produtos (público)
- `POST /api/interests` — registra um nome na lista de interessadas
  (nome, WhatsApp, e-mail, observações)
- `POST /api/auth/setup` — cria a 1ª conta admin (só sem nenhuma conta)
- `POST /api/auth/login` · `POST /api/auth/logout` · `GET /api/auth/me`
- `/api/admin/*` — resumo, interessadas (+ CSV), conteúdos, produtos,
  galeria (editar legenda/categoria — upload de foto desativado),
  textos, contas (só admin) — tudo com login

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

Com o Neon, os dados vivem fora do Render. Faça backup de vez em quando
pelo painel do Neon (**Branches → Backup** / exportação) ou pelo painel
do site (aba **Interessadas → Exportar CSV**). Sem Neon (SQLite local),
copie regularmente `data/curadas.db` da hospedagem.

## Checklist para colocar no ar

- [ ] Subir o código para GitHub/GitLab
- [ ] Criar o Web Service no Render (ou Railway/Fly/VPS) — plano Free
- [ ] Criar o projeto gratuito no Neon e copiar a connection string
- [ ] No Render, definir `DATABASE_URL` (e `PANEL_USERS` com as 3 contas)
- [ ] Criar a Planilha Google e implantar o Apps Script (`apps-script/Code.gs`) — opcional
- [ ] No Render, definir `SHEETS_WEBHOOK_URL` e `SHEETS_URL` — só se usar a planilha
- [ ] Testar site e painel no endereço provisório
- [ ] Fazer uma edição de teste no painel e redeployar para confirmar que ela sobrevive
- [ ] Testar o formulário “Tenho interesse” e conferir a linha no painel/planilha
- [ ] Substituir `logo.svg` pela logo original (opcional, mas recomendado)
- [ ] Apontar o DNS na GoDaddy (CNAME `www` + encaminhamento da raiz)
- [ ] Ativar o domínio personalizado no Render e confirmar o HTTPS
- [ ] Divulgar o link do site
