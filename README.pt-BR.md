[English](README.md) · [Português (Brasil)](README.pt-BR.md) · [简体中文](README.zh-CN.md)

<p align="center">
  <img src="src-tauri/icons/icon.png" alt="Hermes Bot" width="88">
</p>

<h1 align="center">Hermes Bot</h1>

<p align="center"><strong>Fale com os seus bots.</strong></p>

<p align="center">
  <a href="https://github.com/ID42Studio/hermes-bot/actions/workflows/ci.yml"><img src="https://github.com/ID42Studio/hermes-bot/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/ID42Studio/hermes-bot/releases/latest"><img src="https://img.shields.io/github/v/release/ID42Studio/hermes-bot?display_name=tag" alt="Última versão"></a>
  <a href="https://github.com/ID42Studio/hermes-bot/releases/latest"><img src="https://img.shields.io/badge/Linux%20%C2%B7%20Windows%20%C2%B7%20macOS%20%C2%B7%20Android-2a3cc7" alt="Linux, Windows, macOS e Android"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="Licença MIT"></a>
</p>

<p align="center">
  <img src="docs/readme/hero.png" alt="Conversa no desktop com o Hermes. A barra lateral lista os bots e uma sala Planning. O fio mostra uma tabela, código e um preview HTML escrito pelo bot." width="960">
</p>

<p align="center"><em>Conversa no desktop contra o gateway de demonstração. O cabeçalho é a barra da janela.</em></p>

Um cliente discreto, para desktop e Android, de um gateway [Hermes Agent](https://github.com/NousResearch/hermes-agent) que você já executa. Uma conversa, um avatar que se move enquanto o bot trabalha, e uma linha curta dizendo o que ele está fazendo. O resto fica a um clique.

## Conteúdo

- [O que é](#o-que-é)
- [Conceitos](#conceitos)
- [Recursos](#recursos)
- [Download](#download)
- [Instalação](#instalação)
- [Primeiros passos](#primeiros-passos)
- [Configuração](#configuração)
- [Problemas comuns](#problemas-comuns)
- [Desenvolvimento](#desenvolvimento)
- [Arquitetura](#arquitetura)
- [Estrutura do projeto](#estrutura-do-projeto)
- [Idiomas](#idiomas)
- [Como contribuir](#como-contribuir)
- [Licença](#licença)

## O que é

O Hermes Agent é o agente auto-hospedado. O gateway dele (o Hermes Webapp) guarda os bots, a memória e as ferramentas. O Hermes Bot é o cliente desse gateway. O agente, o modelo e o sandbox ficam no servidor.

O app instalado entra com o usuário e a senha do gateway, ou com o Hermes Cloud: cola o endereço do painel e conclui o acesso nativo no navegador do sistema. Depois pede um tíquete de uso único para o websocket e fala `hermes-gateway-v1` em `/api/ws`. O login e a emissão do tíquete rodam no processo Rust, sem cabeçalho `Origin`, porque o Webapp recusa um cookie gravado a partir da origem do webview. O tíquete fica fora da URL e dos logs. Uma sessão Cloud envia `Authorization: Bearer` ao emitir esse tíquete.

A tela foi feita para ficar quieta. Você fala com um bot numa conversa contínua. Enquanto a resposta anda, o avatar dá um pulinho, e poucas palavras nomeiam o passo ("Pensando", "Escrevendo um arquivo", "Trabalhando nisso"). Modelo, habilidades, agendas, arquivos e busca abrem pelo cabeçalho ou por Editar bot.

## Conceitos

Cinco palavras aparecem pelo app. Cada uma quer dizer uma coisa.

| Palavra     | O que é                                                                                                                                                                       |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Host**    | A instalação do Hermes em que você entra: um endereço com usuário e senha, ou um painel do Hermes Cloud.                                                                      |
| **Gateway** | Um gateway Hermes Agent nesse host. Um host pode listar vários (Ajustes > Gateways no Hermes Desktop). Um fica aberto por vez, e os outros são alcançados pelo relay do host. |
| **Conexão** | Um host salvo neste aparelho, com o próprio login. Dá para salvar vários; trocar reinicia o app no outro host.                                                                |
| **Bot**     | Um perfil do Hermes no gateway aberto: a própria conversa, persona, modelo, habilidades, ferramentas, conectores, logins e servidores MCP.                                    |
| **Sala**    | Um fio compartilhado por dois a seis bots, quando o gateway oferece os métodos `groups`.                                                                                      |

O rodapé da conta mostra a conexão ou o gateway aberto. O menu da conta lista os outros gateways do host e as outras conexões salvas.

## Recursos

**Na conversa**

- Um Bot Chat contínuo por perfil. O histórico fica com aquele bot.
- O fio acompanha a mensagem mais recente até você rolar para longe.
- Salas, quando o gateway anuncia os métodos `groups`. Uma sala é um fio compartilhado, de dois a seis bots. As configurações dela adicionam e removem bots, convidam um de outro gateway do host e escolhem quem responde a uma mensagem sem @.
- Aprovações e perguntas de esclarecimento, respondidas no fio. Um segredo, um acesso salvo, o desbloqueio de um gerenciador de senhas e um código de verificação abrem numa janela segura.
- Respostas, anexos e comandos com barra.
- Voz: toque no microfone, fale, e a transcrição do próprio gateway coloca as palavras no campo de mensagem para revisar antes de enviar. Precisa de um Hermes Agent com `/api/audio/transcribe` e um provedor de STT configurado no gateway.
- Ouvir: o alto-falante embaixo de uma resposta lê o texto com a voz do bot (`/api/audio/speak`, o provedor de TTS configurado no gateway). Conversar sem as mãos (o botão de onda) ouve até você fazer uma pausa, envia o que foi dito, lê a resposta e volta a ouvir. Duas vezes sem fala ou o × encerram.
- Enquanto um turno roda: Ajustar a resposta, Colocar na fila, ou Parar e enviar.

**Enquanto trabalha**

- Um avatar procedural, o mesmo formato em todo dispositivo, sem letra. Ele se move enquanto aquele bot está ocupado.
- Uma linha de estado sob a última mensagem: o avatar e uma frase curta. A linha não entra no histórico.
- Depois de oito segundos, ou de um segundo passo, a frase vira "Trabalhando nisso". Depois de vinte segundos entra o tempo decorrido. "Parado por você" some depois de três segundos.

**Quando você abre**

- Modelo, raciocínio e modo rápido, por conversa.
- Editar bot, por bot: perfil e cor, ferramentas (ações, o provedor que cada uma usa e habilidades), modelo e persona, e uma aba Acessos com os conectores, os logins salvos, as chaves e os servidores MCP do bot. Uma ação ligada sem a chave dela avisa e abre Chaves.
- Um painel lateral com Atividade (trabalho ao vivo e agendas editáveis), Biblioteca (arquivos) e Memória, onde você lê, edita e apaga o que o bot lembra. As conversas anteriores também ficam ali, com as execuções das tarefas programadas num grupo fechado.
- Previews de PDF, HTML e outros arquivos que o bot produz. O HTML sai da própria origem, para os scripts dele rodarem.
- Busca na conversa aberta e a lista Precisa de você, com aprovações, perguntas, segredos e agendas que falharam.
- Notificações do sistema. O interruptor fica em Ajustes.
- Claro, escuro, ou seguir o sistema. Inglês, português do Brasil, espanhol, francês, alemão, russo, japonês e chinês simplificado e tradicional.
- Um ícone na bandeja (desktop) que mostra o avatar do bot mais ocupado enquanto ele trabalha, e um menu de Bots recentes com o estado de cada um.
- Sobre o Hermes Bot, uma seção dos Ajustes, com a versão do app, a plataforma, a versão do gateway e um relatório "Copiar detalhes" para abrir issues. A linha Sobre nos Ajustes avisa quando há versão nova esperando.
- Atualização automática no desktop. Um cartão na barra lateral oferece a versão nova, e Ajustes > Sobre o Hermes Bot tem o botão para procurar atualizações. No Android, o mesmo cartão baixa o APK novo, e você confirma a instalação.
- Ajustes > Abrir no Hermes abre as páginas do próprio gateway para plugins, mensageria, política de segurança, servidor e backup.

**Gateways e conexões**

- Todo gateway cadastrado no host aparece depois de um único login. O menu da conta e os Ajustes trocam entre eles. Se uma resposta ainda está rodando, o app pergunta antes.
- Ao voltar a um gateway, as conversas e salas que mudaram enquanto outro estava aberto ganham a marca de novidade.
- Conexões salvas para outros hosts, cada uma com o próprio login. Ajustes > Conta e conexões renomeia, muda a cor, desconecta ou remove.
- Ajustes > Modelo e gateways salva a chave do provedor e o modelo principal no gateway. O app não guarda a chave.

**O que um bot pode acessar**

- Conectores: apps hospedados como Gmail, Google Agenda e Notion. O login abre no navegador do sistema, e a conta fica no gateway.
- Senhas e logins: o bot entra nos sites por você. As senhas ficam criptografadas no gateway e nunca voltam para o app. Gerenciadores de senha no gateway (1Password, Bitwarden) podem ser desbloqueados e ligados ou desligados.
- Chaves: as chaves de API que as ações do bot leem (Brave Search, Browserbase, ElevenLabs e outras), e chaves personalizadas para os scripts, as habilidades e os servidores MCP dele. O valor vai para o `.env` daquele bot no gateway e nunca volta para o app.
- Servidores MCP: locais (uma linha de comando) ou remotos (uma URL, com token ou OAuth). Salvar testa o servidor e lista as ferramentas.

**Teclas**

| Tecla                   | Ação                                                     |
| ----------------------- | -------------------------------------------------------- |
| Ctrl ou Cmd + K         | Ir para um bot, sala ou gateway                          |
| Ctrl ou Cmd + 1 a 9     | Abrir um dos nove primeiros bots                         |
| Ctrl ou Cmd + N         | Nova conversa com o bot aberto                           |
| Enter, Shift + Enter    | Enviar, nova linha                                       |
| Ctrl ou Cmd + F         | Buscar na conversa aberta                                |
| Ctrl ou Cmd + Shift + T | Atividade                                                |
| Ctrl ou Cmd + /         | Mostrar todos os atalhos                                 |
| Ctrl + Shift + 1 a 9    | Trocar para uma conexão salva ou um gateway              |
| Escape                  | Fechar a gaveta, o painel lateral ou o diálogo da frente |

### Enquanto o bot trabalha

O avatar e a frase são o indicador inteiro. O botão de enviar vira parar.

<p align="center">
  <img src="docs/readme/working.gif" alt="Animação da linha de trabalho: o avatar do bot ao lado de Working on it, e o botão de enviar como parar." width="960">
</p>

### Entrar e configurar

Entrar é o endereço do gateway, um usuário e uma senha. Hermes Cloud é a outra escolha no mesmo cartão: cole o endereço do painel e o app instalado abre o navegador do sistema. Idioma e o diagnóstico ficam em Idioma e diagnóstico. Ajustes abre numa lista curta: Geral, Conta e conexões, Modelo e gateways, Acessos do bot, Abrir no Hermes e Sobre o Hermes Bot. A senha, ou o token de acesso e o token de renovação do Cloud, fica no aparelho. Trocar o servidor ou o usuário pede a senha de novo. Uma sessão Cloud oferece Entrar de novo.

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/readme/signin.png" alt="Entrar no Hermes: endereço do servidor, usuário, senha e a seção Idioma e diagnóstico recolhida. O preview no navegador também oferece Usar o servidor de demonstração." width="440">
      <br><em>Entrada. O botão de demonstração existe só no preview do navegador. O app instalado não o mostra.</em>
    </td>
    <td width="50%" valign="top">
      <img src="docs/readme/settings.png" alt="A lista de Ajustes: Geral, Conta e conexões, Modelo e gateways, Acessos do bot, Abrir no Hermes e Sobre o Hermes Bot." width="440">
      <br><em>Ajustes numa sessão de demonstração, por isso o servidor é o preview local.</em>
    </td>
  </tr>
</table>

Hermes Cloud é a outra aba desse cartão. O endereço abaixo é um placeholder.

<img src="docs/readme/cloud-signin.png" alt="Entrar no Hermes com Hermes Cloud selecionado. O endereço do painel é https://hermes.example.com, e Idioma e diagnóstico continua recolhido." width="440">

### O que um bot pode acessar

Editar bot > Acessos junta tudo o que um bot pode usar: Conectores, Senhas e logins, Chaves e Servidores MCP. Cada perfil do Hermes tem os seus, então a aba trabalha no bot aberto. As mudanças nela vão para o gateway na hora; não há o que salvar. Em Ajustes, o atalho "Acessos do bot" abre a mesma aba.

Toda linha segue um padrão: o nome com um único status (verde funcionando, âmbar precisa de atenção, vermelho com erro, contorno desligado), no máximo uma ação na linha e o resto no menu ⋯, com Remover por último.

<img src="docs/readme/access.png" alt="Editar bot no painel lateral, na aba Acessos. Conectores lista Gmail (conectado) com a conta work, Google Agenda (precisa entrar de novo) com o botão Entrar de novo, e Slack (desligado) com Ligar." width="340">

### No telefone

A mesma interface. O cabeçalho guarda o nome do bot, a lista abre pelo menu, e a conexão é o ponto à direita. No Android isso fica dentro das barras do sistema.

<table>
  <tr>
    <td width="33%" valign="top"><img src="docs/readme/mobile-light.png" alt="Layout do telefone no modo claro, com o nome do bot no cabeçalho e uma tabela, código e arquivos na conversa." width="220"></td>
    <td width="33%" valign="top"><img src="docs/readme/mobile-dark.png" alt="O mesmo layout do telefone no modo escuro." width="220"></td>
    <td width="33%" valign="top"><img src="docs/readme/mobile-drawer.png" alt="Lista de bots no telefone, com Hermes, Pesquisa e uma sala Planning." width="220"></td>
  </tr>
</table>

Mais capturas de tarefas, arquivos, salas e diálogos estão em [`docs/screenshots/`](docs/screenshots/).

## Download

Os instaladores atuais estão na [última versão](https://github.com/ID42Studio/hermes-bot/releases/latest). Os arquivos se chamam `hermes-bot-<version>-<os>-<arch>`.

| Plataforma                 | Arquivo                                      |
| -------------------------- | -------------------------------------------- |
| Linux, Debian e Ubuntu     | `hermes-bot-<version>-linux-amd64.deb`       |
| Linux, sem gerenciador     | `hermes-bot-<version>-linux-amd64.AppImage`  |
| Linux, Fedora e outros RPM | `hermes-bot-<version>-linux-amd64.rpm`       |
| Windows, instalador        | `hermes-bot-<version>-windows-x64-setup.exe` |
| Windows, pacote MSI        | `hermes-bot-<version>-windows-x64.msi`       |
| Android, arm64             | `hermes-bot-<version>-android-arm64.apk`     |
| macOS, Apple silicon       | `hermes-bot-<version>-macos-arm64.dmg`       |

A imagem de disco do macOS entra quando essa build termina. Um runner de macOS ausente deixa os outros arquivos no lugar. As builds publicadas são amd64 no Linux, x64 no Windows, arm64 no Android e Apple silicon no macOS.

## Instalação

**Debian e Ubuntu.** O `apt` traz as bibliotecas de WebKit e GTK de que o pacote depende:

```bash
sudo apt install ./hermes-bot-<version>-linux-amd64.deb
hermes-bot
```

`sudo dpkg -i` no mesmo arquivo e, se faltar uma biblioteca, `sudo apt-get install -f`.

**RPM.** No Fedora:

```bash
sudo dnf install ./hermes-bot-<version>-linux-amd64.rpm
```

**AppImage.** Marque como executável e rode:

```bash
chmod +x hermes-bot-<version>-linux-amd64.AppImage
./hermes-bot-<version>-linux-amd64.AppImage
```

Se ele sair porque falta o FUSE 2 (`libfuse.so.2`), instale `libfuse2` (no Ubuntu 24.04, `libfuse2t64`) ou inicie com `--appimage-extract-and-run`.

**Windows.** Rode o instalador `.exe`, ou instale o `.msi`. Essas builds não têm assinatura de código, então o SmartScreen pode pedir para manter o arquivo.

**Android.** Copie o APK para o telefone e abra. Permita a instalação a partir do app que abriu o arquivo (Arquivos ou Chrome). Android 8 ou mais novo, arm64. O APK publicado é assinado com a chave de release. Uma versão posterior assinada com essa mesma chave substitui a instalação no lugar. Um telefone que ainda tem uma build assinada com uma chave antiga precisa ser desinstalado uma vez. Deixe o APK como foi publicado: descompactar e compactar de novo faz o Android recusar o pacote. Como criar a chave está em [docs/RELEASING.md](docs/RELEASING.md).

**macOS.** Abra a imagem de disco e arraste o Hermes Bot para Aplicativos. A imagem não é assinada nem notarizada, então o Gatekeeper bloqueia a primeira abertura. No macOS 15 ou mais novo, tente abrir uma vez e depois escolha Abrir Mesmo Assim em Ajustes do Sistema > Privacidade e Segurança. Num macOS anterior, clique com o botão direito no app, escolha Abrir e depois Abrir de novo.

**Atualizações.** O app de desktop procura versões novas sozinho e as oferece na barra lateral. Uma instalação `.deb` ou `.rpm` pede a senha de administrador. As versões 0.16.1 e anteriores não conseguem se atualizar: instale uma atual à mão uma vez. No Android, o mesmo cartão abre o download do APK novo, e você abre o arquivo para instalar. As versões 0.18.8 e anteriores não procuram atualização.

## Primeiros passos

Você precisa de um gateway Hermes Agent que aceite login por senha e fale `hermes-gateway-v1`. Este repositório entrega o cliente. O preview no navegador, mais abaixo, fala com um substituto local.

1. Instale o app da sua plataforma e abra o Hermes Bot.
2. Informe o endereço do gateway. Tem de ser `http` ou `https`, sem usuário nem senha na URL.
3. Informe o usuário e a senha do gateway e toque em Entrar.
4. A senha fica no chaveiro do sistema (um item `conn:<id>` por conexão salva, sob `dev.hermes.bot` no desktop; o Android Keystore no telefone). A abertura seguinte entra sozinha.
5. Escolha um bot. Cada um tem uma única conversa contínua. As salas aparecem na barra lateral quando aquele gateway as oferece.

Hermes Cloud, na mesma tela, é para o endereço de um painel. O app instalado abre o navegador do sistema, conclui o acesso nativo com PKCE do gateway e guarda o token de acesso e o de renovação no mesmo item do chaveiro. A prévia no navegador não faz esse passo.

O campo do servidor começa vazio. `https://hermes.example.com` é um placeholder, não um servidor que o app abre. Digite o endereço do seu gateway. Um endereço já salvo no aparelho é mantido.

Para ver a interface sozinha, use o preview do navegador em [Desenvolvimento](#desenvolvimento) e escolha **Usar o servidor de demonstração** (`demo` / `demo`). Esse botão faz parte do preview no navegador.

## Configuração

| O quê                    | Onde fica                                                                                                                                                                                                                                                                                           |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Endereço e usuário       | Entrada, ou Ajustes > Conta e conexões. Salvar e reconectar pede a senha.                                                                                                                                                                                                                           |
| Senha                    | Chaveiro do sistema, um item por conexão salva. `HERMES_BOT_SECRET_BACKEND=file` grava um arquivo privado (modo `0600` no Unix, lista de acesso só do seu usuário e do SYSTEM no Windows). Sem chaveiro, o desktop usa esse arquivo, e Ajustes > Conta e conexões marca cada conexão guardada nele. |
| Conexões salvas          | Ajustes > Conta e conexões. O `connections.json` na pasta de dados do app lista as conexões, sem segredos.                                                                                                                                                                                          |
| Gateway em uso           | Menu da conta ou Ajustes > Modelo e gateways, ou Ctrl+Shift+1 a 9. A lista fica no host; o app guarda só qual foi aberto por último.                                                                                                                                                                |
| Chave e modelo principal | Ajustes > Modelo e gateways. Ficam salvos no gateway, não no aparelho.                                                                                                                                                                                                                              |
| Conectores, logins, MCP  | Editar bot > Acessos, por bot. Ficam no gateway. Contas, senhas e tokens nunca voltam para o app.                                                                                                                                                                                                   |
| Tokens do Hermes Cloud   | O mesmo item do chaveiro da senha. Em Ajustes aparecem o endereço do painel e Entrar de novo.                                                                                                                                                                                                       |
| Idioma                   | O primeiro idioma do aparelho que o app tem, ou inglês. Dá para trocar em Ajustes. A escolha fica no aparelho.                                                                                                                                                                                      |
| Aparência                | Seguir o sistema, claro ou escuro.                                                                                                                                                                                                                                                                  |
| Notificações             | Ajustes. Aprovações, perguntas e agendas que falharam, com outro bot aberto ou a janela em segundo plano.                                                                                                                                                                                           |
| Diagnóstico              | Ajustes, ou `HERMES_BOT_DEBUG=1`. O arquivo guarda nomes de método e códigos de erro. O caminho aparece em Ajustes.                                                                                                                                                                                 |

## Problemas comuns

O texto abaixo é a mensagem do app, em inglês na interface quando o idioma é inglês.

| Mensagem ou sintoma                                                  | O que verificar                                                                                                                                                                    |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unknown username or password.                                        | A conta do gateway. O Hermes Bot usa esse login.                                                                                                                                   |
| The server could not be reached.                                     | A URL, e se este aparelho consegue abri-la. Um host Tailscale responde só naquela tailnet.                                                                                         |
| Enter an http or https address, with no user or password in the URL. | Só o esquema e o host. Usuário e senha têm campos próprios.                                                                                                                        |
| The gateway did not accept this connection protocol.                 | O servidor precisa selecionar `hermes-gateway-v1`.                                                                                                                                 |
| The session expired. Sign in again.                                  | Saia e entre de novo. O tíquete é de uso único.                                                                                                                                    |
| The credential store on this device could not be opened.             | No desktop, defina `HERMES_BOT_SECRET_BACKEND=file` e entre de novo.                                                                                                               |
| Too many attempts. Wait a moment and try again.                      | O limite do gateway. Espere e tente outra vez.                                                                                                                                     |
| O macOS diz que o app não pode ser aberto.                           | A imagem não é assinada. Use os passos de Abrir em [Instalação](#instalação).                                                                                                      |
| O AppImage não faz nada, ou cita `libfuse.so.2`.                     | `chmod +x` e a nota de FUSE em [Instalação](#instalação).                                                                                                                          |
| O Android recusa a atualização.                                      | O APK novo precisa da mesma chave do app instalado, e precisa continuar empacotado. Um certificado diferente exige uma desinstalação. Veja [docs/RELEASING.md](docs/RELEASING.md). |
| "<nome> não respondeu", com Tentar de novo e Voltar para <host>.     | O outro gateway está desligado ou fora do alcance do host. O login no host continua valendo.                                                                                       |
| Os conectores estão desligados neste gateway.                        | Ligue no Hermes do gateway (`hermes connectors`) ou entre numa conta Nous por lá.                                                                                                  |
| Este gateway não oferece Senhas e logins, ou conectores.             | Atualize o Hermes no gateway. A aba mostra um aviso no lugar de um erro.                                                                                                           |
| Um pedido falhou e o texto não basta.                                | Marque Registrar diagnóstico. Leia o `debug.log` no caminho que aparece em Ajustes.                                                                                                |

## Desenvolvimento

**Pré-requisitos**

- Node.js 22
- Rust 1.100.1, fixado em `rust-toolchain.toml` (`rustfmt` e `clippy`)
- Bibliotecas de desktop no Linux: `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `librsvg2-dev`, `libayatana-appindicator3-dev`, `patchelf`, `libssl-dev`, `build-essential`, `curl`. O pacote `.rpm` também precisa do pacote `rpm`.
- Android: Android SDK (`platforms;android-37.0`, `build-tools;35.0.0`), NDK `27.2.12479018`, Java 21 e o alvo Rust `aarch64-linux-android`

```bash
npm install
npm test
npm run dev:mock
npm run dev
```

O mock escuta em `http://127.0.0.1:8787`. O Vite escuta em `http://127.0.0.1:1420` e faz proxy de `/auth` e `/api`. Abra essa página e escolha **Usar o servidor de demonstração**.

As verificações que o CI roda:

```bash
npm run typecheck
npm run lint
npm run format:check
npm test
cargo fmt --check --manifest-path src-tauri/Cargo.toml
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
```

**Build**

| Plataforma | Comando                                             | Saída                                                         |
| ---------- | --------------------------------------------------- | ------------------------------------------------------------- |
| Linux      | `./scripts/build-linux.sh`                          | `.deb` e, quando o empacotamento FUSE funciona, AppImage      |
| Linux      | `npm run tauri -- build --bundles deb,appimage,rpm` | O mesmo, mais `.rpm` quando a ferramenta `rpm` está instalada |
| Windows    | `npm run tauri -- build --bundles nsis,msi`         | `.exe` de instalação e `.msi`                                 |
| macOS      | `npm run tauri -- build --bundles app,dmg`          | `.app` e `.dmg`                                               |
| Android    | `./scripts/build-android.sh`                        | APK arm64 em `artifacts/`                                     |

Android, numa máquina que já tem o SDK:

```bash
export ANDROID_HOME="$HOME/android-sdk"
export NDK_HOME="$ANDROID_HOME/ndk/27.2.12479018"
./scripts/build-android.sh
```

O script gera um APK arm64. Bibliotecas nativas e `resources.arsc` ficam sem compressão e alinhados a 16 KB. Deixe o APK empacotado. A cópia é `artifacts/hermes-bot-<version>-debug.apk`.

Builds locais e pull requests assinam com a chave de depuração que o Android SDK gera sozinho (`~/.android/debug.keystore`). Este repositório não guarda keystore, e esses builds não precisam de segredos de assinatura.

O bump, a tag, os arquivos que o CI envia e as chaves de assinatura do Android e das atualizações estão em [docs/RELEASING.md](docs/RELEASING.md).

## Arquitetura

```mermaid
flowchart LR
  ui[Interface React]
  shell[Shell Tauri]
  secrets["Chaveiro ou Android Keystore<br/>um item por conexão"]
  subgraph host[Host Hermes, a conexão ativa]
    gateway[Gateway próprio]
    relay["relay do host /api/relay"]
    other[Outros gateways do host]
  end
  ui --> shell
  shell --- secrets
  shell -->|"login por senha, sem Origin, ou bearer do Cloud"| gateway
  shell -->|tíquete de uso único| gateway
  shell -->|WebSocket hermes-gateway-v1| gateway
  shell -->|relay_ticket| relay
  relay --> other
```

A interface React desenha a conversa. O shell guarda o que precisa sair do webview: a senha ou os tokens do Cloud, o pote de cookies, o socket, os bytes dos arquivos e os previews HTML. Ele armazena o login, entra, emite o tíquete e segura o socket. O login por senha usa o pote de cookies. O login Cloud usa os endpoints nativos de PKCE no painel colado e depois `Authorization: Bearer` no tíquete. Depois do tíquete, os dois falam `hermes-gateway-v1`. Os quadros voltam como eventos. O HTML que o bot produziu aparece numa origem `hermes-preview:` separada, então os scripts dele rodam sob as regras dessa origem.

Cada conexão salva é um host separado, com o próprio item no chaveiro; trocar de conexão reinicia o app nesse host. Dentro de uma conexão, os outros gateways do host são alcançados pelo relay dele, com um `relay_ticket` de uso único. Contas dos conectores, logins salvos, chaves do provedor e tokens do MCP ficam no gateway, atrás dos métodos `connectors.*`, `vault.*` e REST; o app só mostra o estado deles, e o shell só deixa a interface chamar uma lista fixa de rotas `/api/`.

No preview do navegador não há shell. O Vite encaminha a página ao gateway de mentira em `mock/`, que implementa o mesmo login, o mesmo tíquete e as mesmas formas `hermes-gateway-v1` que os testes usam.

## Estrutura do projeto

| Caminho             | O que é                                                         |
| ------------------- | --------------------------------------------------------------- |
| `src/`              | Interface React, cliente do protocolo e catálogos de i18n       |
| `src/i18n/`         | Catálogo fonte em inglês e as oito traduções                    |
| `src-tauri/`        | Shell Tauri, chaveiro, conexão com o gateway, origem do preview |
| `mock/`             | Gateway local usado pelos testes e pelo preview no navegador    |
| `scripts/`          | Builds de Linux e Android, capturas de tela, empacotamento      |
| `docs/readme/`      | Capturas deste README                                           |
| `docs/screenshots/` | Outras capturas da interface                                    |
| `docs/RELEASING.md` | Como uma tag de versão vira uma versão no GitHub                |

## Idiomas

As strings ficam em `src/i18n/en.ts`, o catálogo fonte e o recurso de reserva. Cada tradução tem as mesmas chaves em seu próprio arquivo: português do Brasil (`pt-BR.ts`), espanhol (`es.ts`), francês (`fr.ts`), alemão (`de.ts`), russo (`ru.ts`), japonês (`ja.ts`), chinês simplificado (`zh-CN.ts`) e chinês tradicional (`zh-TW.ts`). O app começa no primeiro idioma do aparelho que ele tem, ou em inglês, e qualquer um deles pode ser escolhido em Ajustes. Este README também tem edições em [inglês](README.md) e em [chinês simplificado](README.zh-CN.md).

## Como contribuir

Veja [CONTRIBUTING.md](CONTRIBUTING.md). O código de conduta é [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Relate problemas de segurança como descrito em [SECURITY.md](SECURITY.md).

## Licença

[MIT](LICENSE). Copyright (c) 2026 ID42 Studio.
