// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "solady/tokens/ERC20.sol";
import {FixedPointMathLib} from "solady/utils/FixedPointMathLib.sol";
import {MerkleProofLib} from "solady/utils/MerkleProofLib.sol";
import {ECDSA} from "solady/utils/ECDSA.sol";

/// @title Grão (GRAO) — versão 4
/// @notice Moeda minerável, lançamento justo (zero em circulação, sem pré-mine).
///
/// Como nasce o GRAO (igual à versão anterior):
///  - Cada minuto em que alguém minera vira um bloco. Minuto sem ninguém não vira bloco:
///    a moeda "dorme" e a emissão continua de onde parou.
///  - O total emitido até o bloco n é MAXIMO * (1 - 2^(-n / MEIA_VIDA)). Nunca passa de 10 bilhões.
///  - O servidor de conferência soma o trabalho de cada um e registra, de tempos em tempos, uma raiz de
///    Merkle com o total acumulado de cada endereço, junto com o hash do último bloco. Cada pessoa saca o seu.
///
/// Proteção contra o roubo da chave do servidor (versão 3, mantida):
///  - O registro primeiro é PROPOSTO e só passa a valer depois de `espera` segundos (500 blocos =
///    30.000 s na rede real). Até lá os saques continuam pelo registro anterior, e o guardião ou o dono
///    podem CANCELAR a proposta. Quem roubar a chave do servidor e propuser um registro falso não leva
///    nada se ele for cancelado a tempo.
///
/// O que mudou na versão 4 (fila):
///  - Várias propostas podem esperar ao mesmo tempo, cada uma valendo `espera` depois de proposta.
///    Assim o servidor pode registrar com a frequência que quiser e o minerador saca `espera` depois.
///  - Cancelar uma proposta cancela também as que vieram depois dela (foram conferidas contra ela).
///  - O guardião também pode SUSPENDER o publicador (só o dono põe outro). O guardião continua sem
///    poder mexer em saldo, registro ou dono: no pior caso, atrasa registros.
///  - Cada proposta só pode acrescentar os minutos que passaram desde a proposta anterior que valeu
///    (mais uma folga de uma hora). Os minutos "dormidos" de antes não podem ser cobrados de uma vez.
///  - Opcional: um cossignatário (outra máquina) que precisa assinar cada proposta junto com o servidor.
///    Começa desligado; o dono liga quando quiser.
///
/// O que ninguém consegue fazer, nem o servidor nem o criador:
///  - registrar mais blocos do que minutos passados desde o lançamento;
///  - distribuir mais do que a curva permite (mais o que voltou pela reciclagem);
///  - imprimir GRAO por fora: não existe função de emissão livre.
contract Grao is ERC20 {
    uint256 public constant MAXIMO = 10_000_000_000e18;
    uint256 public constant MEIA_VIDA = 1_051_200; // blocos (2 anos de minutos)
    uint256 internal constant LN2_WAD = 693_147_180_559_945_309;
    /// @notice blocos a mais que uma proposta pode ter além dos minutos passados (atrasos da rede)
    uint64 public constant FOLGA_BLOCOS = 60;
    /// @notice quantas propostas podem esperar ao mesmo tempo
    uint64 public constant MAX_FILA = 64;

    uint256 public immutable inicio;
    /// @notice segundos entre a proposta de um registro e o momento em que ele passa a valer
    uint256 public immutable espera;

    address public dono;
    address public donoPendente; // troca de dono em dois passos: o novo precisa aceitar
    address public publicador;
    address public guardiao; // só pode cancelar propostas e suspender o publicador
    address public cossignatario; // se diferente de zero, assina cada proposta junto com o publicador

    // registro em vigor
    uint64 public blocos; // blocos minerados (acumulado), conforme o registro em vigor
    uint64 public epoca; // número do registro em vigor (gravado; ver registroEmVigor)
    uint64 public propostoEm; // quando o registro em vigor foi proposto (base do teto de blocos)
    bytes32 public raiz; // raiz de Merkle de (conta, total acumulado)
    bytes32 public hashBloco; // hash encadeado do bloco número `blocos` (âncora do histórico)
    uint256 public distribuido; // total acumulado distribuído no registro em vigor
    uint256 public emitido; // GRAO novo criado pelos saques
    uint256 public reciclado; // GRAO que entrou no caixa dos mineradores pelos pagamentos
    uint256 public pago; // total pago em saques (novo + reciclado)
    mapping(address => uint256) public sacado; // total já sacado por conta

    struct Proposta {
        uint64 blocos;
        uint64 propostaEm;
        uint64 validaEm;
        uint256 distribuido;
        bytes32 raiz;
        bytes32 hashBloco;
    }

    /// @notice a fila: propostas de número epoca+1 até ultimaProposta (fora disso, ignorar)
    mapping(uint64 => Proposta) public propostas;
    /// @notice número da última proposta na fila (igual a `epoca` quando a fila está vazia)
    uint64 public ultimaProposta;

    event Proposto(uint64 indexed epoca, uint64 blocos, uint256 distribuido, bytes32 raiz, bytes32 hashBloco, uint64 validaEm);
    event Publicado(uint64 indexed epoca, uint64 blocos, uint256 distribuido, bytes32 raiz, bytes32 hashBloco);
    event Cancelado(uint64 indexed epoca, bytes32 raiz, address por);
    event Sacado(address indexed conta, uint256 valor, uint256 total);
    event Pago(
        address indexed pagador,
        address indexed recebedor,
        bytes32 indexed ref,
        uint256 valor,
        uint256 paraRecebedor,
        uint256 queimado,
        uint256 paraMineradores
    );
    event PublicadorTrocado(address indexed publicador);
    event GuardiaoTrocado(address indexed guardiao);
    event CossignatarioTrocado(address indexed cossignatario);
    event DonoTrocado(address indexed dono);
    event DonoProposto(address indexed novo);

    error NaoAutorizado();
    error BlocosDemais();
    error AcimaDaCurva();
    error Retrocesso();
    error ProvaInvalida();
    error NadaASacar();
    error ValorInvalido();
    error DivisaoInvalida();
    error RecebedorInvalido();
    error EnderecoInvalido();
    error FilaCheia();
    error NadaACancelar();
    error AssinaturaInvalida();

    /// @param dono_ quem controla o contrato (troca publicador, guardião e cossignatário; passa o controle)
    /// @param publicador_ a chave do servidor que propõe os registros
    /// @param guardiao_ quem pode cancelar uma proposta (zero: só o dono cancela)
    /// @param inicio_ minuto zero da mineração (unix); 0 = agora
    /// @param espera_ segundos entre a proposta e o registro valer
    constructor(address dono_, address publicador_, address guardiao_, uint256 inicio_, uint256 espera_) {
        if (dono_ == address(0) || publicador_ == address(0)) revert EnderecoInvalido();
        if (espera_ == 0) revert ValorInvalido();
        dono = dono_;
        publicador = publicador_;
        guardiao = guardiao_;
        inicio = inicio_ == 0 ? block.timestamp : inicio_;
        espera = espera_;
        propostoEm = uint64(inicio);
        emit DonoTrocado(dono_);
        emit PublicadorTrocado(publicador_);
        emit GuardiaoTrocado(guardiao_);
    }

    function name() public pure override returns (string memory) {
        return unicode"Grão";
    }

    function symbol() public pure override returns (string memory) {
        return "GRAO";
    }

    // ---------------------------------------------------------------- curva

    /// @notice Total de GRAO que pode existir depois de `n` blocos minerados.
    function emissaoAte(uint256 n) public pure returns (uint256) {
        if (n == 0) return 0;
        // 2^(-n/H) = e^(-n*ln2/H). Arredonda o expoente para baixo (menos emissão, nunca mais).
        uint256 expoente = FixedPointMathLib.mulDiv(n, LN2_WAD, MEIA_VIDA);
        if (expoente >= 42e18) return MAXIMO; // e^-42 < 1e-18: a curva já chegou ao fim
        uint256 resto = uint256(FixedPointMathLib.expWad(-int256(expoente)));
        // arredonda o resto para cima, de novo a favor de emitir menos
        return MAXIMO - FixedPointMathLib.mulWadUp(MAXIMO, resto);
    }

    /// @notice Recompensa do bloco `n` (o primeiro bloco é o 1).
    function recompensaDoBloco(uint256 n) external pure returns (uint256) {
        if (n == 0) return 0;
        uint256 a = emissaoAte(n);
        uint256 b = emissaoAte(n - 1);
        return a > b ? a - b : 0;
    }

    /// @notice Quantos blocos poderiam existir agora (um por minuto desde o lançamento).
    function blocosPossiveis() public view returns (uint256) {
        return block.timestamp <= inicio ? 0 : (block.timestamp - inicio) / 60;
    }

    /// @notice O máximo de blocos que uma proposta feita agora pode ter: os blocos do registro em vigor
    /// mais os minutos desde que ele foi proposto (mais a folga).
    function blocosPermitidos() public view returns (uint256) {
        uint64 k = _numeroEmVigor();
        (uint64 b, uint64 base) = k == epoca ? (blocos, propostoEm) : (propostas[k].blocos, propostas[k].propostaEm);
        uint256 desde = block.timestamp <= base ? 0 : (block.timestamp - base) / 60;
        uint256 teto = uint256(b) + desde + FOLGA_BLOCOS;
        uint256 possiveis = blocosPossiveis();
        return teto < possiveis ? teto : possiveis;
    }

    // ------------------------------------------------------------- registros

    /// @notice Mensagem que o cossignatário assina para a próxima proposta (quando ele está ligado).
    function mensagemDaProposta(uint64 blocos_, uint256 distribuido_, bytes32 raiz_, bytes32 hashBloco_)
        public
        view
        returns (bytes32)
    {
        return ECDSA.toEthSignedMessageHash(
            keccak256(abi.encode("GRAO-PROPOSTA-v4", block.chainid, address(this), ultimaProposta + 1, blocos_, distribuido_, raiz_, hashBloco_))
        );
    }

    /// @notice O servidor propõe o estado acumulado da mineração. Ele entra no fim da fila e só passa a
    /// valer `espera` segundos depois. Precisa ser igual ou maior que a última proposta da fila.
    /// @param assinatura assinatura do cossignatário (vazia enquanto ele estiver desligado)
    function publicar(uint64 blocos_, uint256 distribuido_, bytes32 raiz_, bytes32 hashBloco_, bytes calldata assinatura)
        external
    {
        if (msg.sender != publicador || msg.sender == address(0)) revert NaoAutorizado();
        _efetivar();
        uint64 n = ultimaProposta;
        if (n - epoca >= MAX_FILA) revert FilaCheia();
        (uint64 bAnt, uint256 dAnt) = n == epoca ? (blocos, distribuido) : (propostas[n].blocos, propostas[n].distribuido);
        if (blocos_ < bAnt || distribuido_ < dAnt) revert Retrocesso();
        if (blocos_ > blocosPermitidos()) revert BlocosDemais();
        if (distribuido_ > emissaoAte(blocos_) + reciclado) revert AcimaDaCurva();
        if (cossignatario != address(0)) {
            bytes32 h = mensagemDaProposta(blocos_, distribuido_, raiz_, hashBloco_);
            if (ECDSA.tryRecoverCalldata(h, assinatura) != cossignatario) revert AssinaturaInvalida();
        }
        uint64 validaEm = uint64(block.timestamp + espera);
        unchecked { ++n; }
        propostas[n] = Proposta(blocos_, uint64(block.timestamp), validaEm, distribuido_, raiz_, hashBloco_);
        ultimaProposta = n;
        emit Proposto(n, blocos_, distribuido_, raiz_, hashBloco_, validaEm);
    }

    /// @notice Cancela TODAS as propostas que ainda estão esperando. Só o guardião ou o dono.
    function cancelar() external {
        _efetivar();
        _cancelarDesde(epoca + 1);
    }

    /// @notice Cancela a proposta `n` e as que vieram depois dela; as anteriores continuam na fila.
    function cancelarDesde(uint64 n) external {
        _efetivar();
        _cancelarDesde(n);
    }

    function _cancelarDesde(uint64 n) internal {
        if (msg.sender != guardiao && msg.sender != dono) revert NaoAutorizado();
        uint64 ultima = ultimaProposta;
        if (n <= epoca || n > ultima) revert NadaACancelar();
        for (uint64 i = ultima; i >= n; --i) {
            emit Cancelado(i, propostas[i].raiz, msg.sender);
            delete propostas[i];
        }
        ultimaProposta = n - 1;
    }

    /// @notice Faz valer as propostas cuja espera já acabou. Qualquer um pode chamar (o saque chama sozinho).
    function efetivar() external returns (bool) {
        return _efetivar();
    }

    function _efetivar() internal returns (bool) {
        uint64 ep = epoca;
        uint64 k = _numeroEmVigor();
        if (k == ep) return false;
        for (uint64 i = ep + 1; i <= k; ++i) {
            Proposta storage q = propostas[i];
            emit Publicado(i, q.blocos, q.distribuido, q.raiz, q.hashBloco);
        }
        Proposta memory p = propostas[k];
        blocos = p.blocos;
        distribuido = p.distribuido;
        raiz = p.raiz;
        hashBloco = p.hashBloco;
        propostoEm = p.propostaEm;
        epoca = k;
        return true;
    }

    /// @notice Número da proposta mais nova cuja espera já acabou (ou `epoca`, se nenhuma).
    /// As propostas valem em ordem: a espera é a mesma para todas.
    function _numeroEmVigor() internal view returns (uint64 k) {
        k = epoca;
        uint64 ultima = ultimaProposta;
        while (k < ultima && propostas[k + 1].validaEm <= block.timestamp) {
            unchecked { ++k; }
        }
    }

    /// @notice O registro que vale agora (contando as propostas cuja espera já acabou).
    function registroEmVigor()
        external
        view
        returns (uint64 epoca_, uint64 blocos_, uint256 distribuido_, bytes32 raiz_, bytes32 hashBloco_)
    {
        epoca_ = _numeroEmVigor();
        if (epoca_ == epoca) return (epoca_, blocos, distribuido, raiz, hashBloco);
        Proposta storage p = propostas[epoca_];
        return (epoca_, p.blocos, p.distribuido, p.raiz, p.hashBloco);
    }

    /// @notice A fila agora: o número do registro em vigor e o da última proposta. As propostas
    /// esperando são as de número emVigor+1 até ultima (leia cada uma em `propostas(n)`).
    function fila() external view returns (uint64 emVigor, uint64 ultima) {
        return (_numeroEmVigor(), ultimaProposta);
    }

    // ------------------------------------------------------------------ saque

    /// @notice Saca o GRAO minerado. Qualquer um pode chamar; o GRAO vai sempre para `conta`.
    /// @param total total acumulado da conta no registro em vigor
    function sacar(address conta, uint256 total, bytes32[] calldata prova) external {
        _efetivar();
        bytes32 folha = keccak256(bytes.concat(keccak256(abi.encode(conta, total))));
        if (!MerkleProofLib.verifyCalldata(prova, raiz, folha)) revert ProvaInvalida();
        uint256 ja = sacado[conta];
        if (total <= ja) revert NadaASacar();
        uint256 valor = total - ja;
        sacado[conta] = total;
        pago += valor;
        if (pago > distribuido) revert AcimaDaCurva();

        // paga primeiro com o que voltou pela reciclagem; o resto é GRAO novo
        uint256 caixa = balanceOf(address(this));
        uint256 doCaixa = valor < caixa ? valor : caixa;
        uint256 novo = valor - doCaixa;
        if (doCaixa > 0) _transfer(address(this), conta, doCaixa);
        if (novo > 0) {
            emitido += novo;
            if (emitido > emissaoAte(blocos)) revert AcimaDaCurva();
            _mint(conta, novo);
        }
        emit Sacado(conta, valor, total);
    }

    // --------------------------------------------------------------- pagamento

    /// @notice Paga um pedido com GRAO, com a divisão que QUEM VENDE escolheu:
    ///  - `queimaBps` de cada 10.000 é queimado para sempre;
    ///  - `mineradoresBps` vai para o caixa de reciclagem (dividido entre os mineradores);
    ///  - o resto vai para `recebedor`.
    /// Exemplos: (0, 0) = 100% para quem vende · (5000, 5000) = metade queima, metade mineradores.
    function pagar(address recebedor, uint256 valor, uint16 queimaBps, uint16 mineradoresBps, bytes32 ref) external {
        if (valor == 0) revert ValorInvalido();
        if (uint256(queimaBps) + mineradoresBps > 10_000) revert DivisaoInvalida();
        uint256 queima = (valor * queimaBps) / 10_000;
        uint256 mineradores = (valor * mineradoresBps) / 10_000;
        uint256 paraRecebedor = valor - queima - mineradores; // o arredondamento fica com quem vende
        if (paraRecebedor > 0 && (recebedor == address(0) || recebedor == address(this))) revert RecebedorInvalido();

        if (queima > 0) _burn(msg.sender, queima);
        if (mineradores > 0) {
            _transfer(msg.sender, address(this), mineradores);
            reciclado += mineradores;
        }
        if (paraRecebedor > 0) _transfer(msg.sender, recebedor, paraRecebedor);
        emit Pago(msg.sender, recebedor, ref, valor, paraRecebedor, queima, mineradores);
    }

    // ------------------------------------------------------------- administração

    function trocarPublicador(address novo) external {
        if (msg.sender != dono) revert NaoAutorizado();
        if (novo == address(0)) revert EnderecoInvalido();
        publicador = novo;
        emit PublicadorTrocado(novo);
    }

    /// @notice O guardião (ou o dono) tira o poder do publicador na hora, por exemplo quando a chave
    /// dele vazou. Só o dono põe um publicador novo (trocarPublicador).
    function suspenderPublicador() external {
        if (msg.sender != guardiao && msg.sender != dono) revert NaoAutorizado();
        publicador = address(0);
        emit PublicadorTrocado(address(0));
    }

    /// @notice Troca quem pode cancelar propostas (zero: só o dono cancela).
    function trocarGuardiao(address novo) external {
        if (msg.sender != dono) revert NaoAutorizado();
        guardiao = novo;
        emit GuardiaoTrocado(novo);
    }

    /// @notice Liga (endereço) ou desliga (zero) o cossignatário das propostas.
    function trocarCossignatario(address novo) external {
        if (msg.sender != dono) revert NaoAutorizado();
        cossignatario = novo;
        emit CossignatarioTrocado(novo);
    }

    /// @notice Primeiro passo para passar o controle: o novo dono precisa chamar `aceitarDono`.
    function trocarDono(address novo) external {
        if (msg.sender != dono) revert NaoAutorizado();
        donoPendente = novo;
        emit DonoProposto(novo);
    }

    function aceitarDono() external {
        if (msg.sender != donoPendente || msg.sender == address(0)) revert NaoAutorizado();
        dono = msg.sender;
        donoPendente = address(0);
        emit DonoTrocado(msg.sender);
    }

    /// @notice Renuncia ao controle para sempre: ninguém mais troca o publicador.
    function renunciarDono() external {
        if (msg.sender != dono) revert NaoAutorizado();
        dono = address(0);
        donoPendente = address(0);
        emit DonoTrocado(address(0));
    }
}
