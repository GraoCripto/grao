// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "solady/tokens/ERC20.sol";
import {FixedPointMathLib} from "solady/utils/FixedPointMathLib.sol";
import {MerkleProofLib} from "solady/utils/MerkleProofLib.sol";
import {ECDSA} from "solady/utils/ECDSA.sol";

/// @title Grão (GRAO) — versão 3
/// @notice Moeda minerável, lançamento justo (zero em circulação, sem pré-mine).
///
/// Como nasce o GRAO (igual à versão anterior):
///  - Cada minuto em que alguém minera vira um bloco. Minuto sem ninguém não vira bloco:
///    a moeda "dorme" e a emissão continua de onde parou.
///  - O total emitido até o bloco n é MAXIMO * (1 - 2^(-n / MEIA_VIDA)). Nunca passa de 10 bilhões.
///  - O servidor de conferência soma o trabalho de cada um e registra, uma vez por dia, uma raiz de
///    Merkle com o total acumulado de cada endereço, junto com o hash do último bloco. Cada pessoa saca o seu.
///
/// O que mudou na versão 3 (proteção contra o roubo da chave do servidor):
///  - O registro primeiro é PROPOSTO e só passa a valer depois de `espera` segundos (24 h na rede
///    real). Até lá os saques continuam pelo registro anterior, e o guardião ou o dono podem CANCELAR
///    a proposta. Quem roubar a chave do servidor e propuser um registro falso não leva nada se ele
///    for cancelado a tempo.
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

    uint256 public immutable inicio;
    /// @notice segundos entre a proposta de um registro e o momento em que ele passa a valer
    uint256 public immutable espera;

    address public dono;
    address public donoPendente; // troca de dono em dois passos: o novo precisa aceitar
    address public publicador;
    address public guardiao; // só pode cancelar propostas
    address public cossignatario; // se diferente de zero, assina cada proposta junto com o publicador

    // registro em vigor
    uint64 public blocos; // blocos minerados (acumulado), conforme o registro em vigor
    uint64 public epoca; // quantos registros já passaram a valer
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
        uint64 validaEm; // zero: nenhuma proposta esperando
        uint256 distribuido;
        bytes32 raiz;
        bytes32 hashBloco;
    }

    /// @notice registro proposto que ainda não passou a valer (validaEm == 0: nenhum)
    Proposta public proposta;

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
    error PropostaEsperando();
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

    /// @notice O máximo de blocos que uma proposta feita agora pode ter.
    function blocosPermitidos() public view returns (uint256) {
        (uint64 b, , , , uint64 base) = _emVigor();
        uint256 desde = block.timestamp <= base ? 0 : (block.timestamp - base) / 60;
        uint256 teto = uint256(b) + desde + FOLGA_BLOCOS;
        uint256 possiveis = blocosPossiveis();
        return teto < possiveis ? teto : possiveis;
    }

    // ------------------------------------------------------------- registros

    /// @notice Mensagem que o cossignatário assina para uma proposta (quando ele está ligado).
    function mensagemDaProposta(uint64 blocos_, uint256 distribuido_, bytes32 raiz_, bytes32 hashBloco_)
        public
        view
        returns (bytes32)
    {
        (, , , , , uint64 ep) = _emVigorComEpoca();
        return ECDSA.toEthSignedMessageHash(
            keccak256(abi.encode("GRAO-PROPOSTA-v3", block.chainid, address(this), ep + 1, blocos_, distribuido_, raiz_, hashBloco_))
        );
    }

    /// @notice O servidor propõe o estado acumulado da mineração. Ele só passa a valer depois de `espera`.
    /// @param assinatura assinatura do cossignatário (vazia enquanto ele estiver desligado)
    function publicar(uint64 blocos_, uint256 distribuido_, bytes32 raiz_, bytes32 hashBloco_, bytes calldata assinatura)
        external
    {
        if (msg.sender != publicador) revert NaoAutorizado();
        _efetivar();
        if (proposta.validaEm != 0) revert PropostaEsperando();
        if (blocos_ < blocos || distribuido_ < distribuido) revert Retrocesso();
        if (blocos_ > blocosPermitidos()) revert BlocosDemais();
        if (distribuido_ > emissaoAte(blocos_) + reciclado) revert AcimaDaCurva();
        if (cossignatario != address(0)) {
            bytes32 h = mensagemDaProposta(blocos_, distribuido_, raiz_, hashBloco_);
            if (ECDSA.tryRecoverCalldata(h, assinatura) != cossignatario) revert AssinaturaInvalida();
        }
        uint64 validaEm = uint64(block.timestamp + espera);
        proposta = Proposta(blocos_, uint64(block.timestamp), validaEm, distribuido_, raiz_, hashBloco_);
        emit Proposto(epoca + 1, blocos_, distribuido_, raiz_, hashBloco_, validaEm);
    }

    /// @notice Cancela a proposta que ainda está esperando. Só o guardião ou o dono.
    function cancelar() external {
        if (msg.sender != guardiao && msg.sender != dono) revert NaoAutorizado();
        _efetivar();
        Proposta memory p = proposta;
        if (p.validaEm == 0) revert NadaACancelar();
        delete proposta;
        emit Cancelado(epoca + 1, p.raiz, msg.sender);
    }

    /// @notice Faz valer a proposta cuja espera já acabou. Qualquer um pode chamar (o saque chama sozinho).
    function efetivar() external returns (bool) {
        return _efetivar();
    }

    function _efetivar() internal returns (bool) {
        Proposta memory p = proposta;
        if (p.validaEm == 0 || block.timestamp < p.validaEm) return false;
        blocos = p.blocos;
        distribuido = p.distribuido;
        raiz = p.raiz;
        hashBloco = p.hashBloco;
        propostoEm = p.propostaEm;
        delete proposta;
        unchecked { ++epoca; }
        emit Publicado(epoca, p.blocos, p.distribuido, p.raiz, p.hashBloco);
        return true;
    }

    /// @notice O registro que vale agora (contando uma proposta cuja espera já acabou).
    function registroEmVigor()
        external
        view
        returns (uint64 epoca_, uint64 blocos_, uint256 distribuido_, bytes32 raiz_, bytes32 hashBloco_)
    {
        uint64 base_;
        (blocos_, distribuido_, raiz_, hashBloco_, base_, epoca_) = _emVigorComEpoca();
    }

    function _emVigor() internal view returns (uint64, uint256, bytes32, bytes32, uint64) {
        (uint64 b, uint256 d, bytes32 r, bytes32 h, uint64 base,) = _emVigorComEpoca();
        return (b, d, r, h, base);
    }

    function _emVigorComEpoca() internal view returns (uint64, uint256, bytes32, bytes32, uint64, uint64) {
        Proposta memory p = proposta;
        if (p.validaEm != 0 && block.timestamp >= p.validaEm) {
            return (p.blocos, p.distribuido, p.raiz, p.hashBloco, p.propostaEm, epoca + 1);
        }
        return (blocos, distribuido, raiz, hashBloco, propostoEm, epoca);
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
