// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "solady/tokens/ERC20.sol";
import {FixedPointMathLib} from "solady/utils/FixedPointMathLib.sol";
import {MerkleProofLib} from "solady/utils/MerkleProofLib.sol";

/// @title Grão (GRAO)
/// @notice Moeda minerável, lançamento justo (zero em circulação, sem pré-mine).
///
/// Como nasce o GRAO:
///  - Cada minuto em que alguém minera vira um bloco. Minuto sem ninguém não vira bloco:
///    a moeda "dorme" e a emissão continua de onde parou.
///  - A recompensa cai um pouquinho a cada bloco: o total emitido até o bloco n é
///    MAXIMO * (1 - 2^(-n / MEIA_VIDA)). Nunca passa de 10 bilhões (sem emissão de cauda).
///  - O servidor de conferência soma o trabalho de cada um e publica, uma vez por dia,
///    uma raiz de Merkle com o total acumulado de cada endereço. Cada pessoa saca o seu.
///  - Junto, publica o hash do último bloco (cada bloco é encadeado no anterior). Depois de
///    gravado aqui, nem o servidor consegue reescrever o histórico de blocos sem que dê
///    para perceber: o hash recalculado deixaria de bater com o gravado no contrato.
///
/// O que ninguém consegue fazer, nem o servidor nem o criador:
///  - publicar mais blocos do que minutos passados desde o lançamento;
///  - distribuir mais do que a curva permite (mais o que voltou pela reciclagem);
///  - imprimir GRAO por fora: não existe função de emissão livre.
contract Grao is ERC20 {
    uint256 public constant MAXIMO = 10_000_000_000e18;
    uint256 public constant MEIA_VIDA = 1_051_200; // blocos (2 anos de minutos)
    uint256 internal constant LN2_WAD = 693_147_180_559_945_309;

    uint256 public immutable inicio;

    address public dono;
    address public donoPendente; // troca de dono em dois passos: o novo precisa aceitar
    address public publicador;

    uint64 public blocos; // blocos minerados (acumulado), conforme a última publicação
    uint64 public epoca; // quantas publicações já foram feitas
    bytes32 public raiz; // raiz de Merkle de (conta, total acumulado)
    bytes32 public hashBloco; // hash encadeado do bloco número `blocos` (âncora do histórico)
    uint256 public distribuido; // total acumulado distribuído na última publicação
    uint256 public emitido; // GRAO novo criado pelos saques
    uint256 public reciclado; // GRAO que entrou no caixa dos mineradores pelos pagamentos
    uint256 public pago; // total pago em saques (novo + reciclado)
    mapping(address => uint256) public sacado; // total já sacado por conta

    event Publicado(uint64 indexed epoca, uint64 blocos, uint256 distribuido, bytes32 raiz, bytes32 hashBloco);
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

    /// @param dono_ quem controla o contrato (só pode trocar o publicador e passar o controle).
    ///        Pode ser diferente de quem publica o contrato: assim o dono fica numa carteira
    ///        pessoal e a chave usada no servidor nunca controla nada.
    constructor(address dono_, address publicador_, uint256 inicio_) {
        if (dono_ == address(0) || publicador_ == address(0)) revert EnderecoInvalido();
        dono = dono_;
        publicador = publicador_;
        inicio = inicio_ == 0 ? block.timestamp : inicio_;
        emit DonoTrocado(dono_);
        emit PublicadorTrocado(publicador_);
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

    // ------------------------------------------------------------- publicação

    /// @notice O servidor publica o estado acumulado da mineração e o hash do último bloco.
    function publicar(uint64 blocos_, uint256 distribuido_, bytes32 raiz_, bytes32 hashBloco_) external {
        if (msg.sender != publicador) revert NaoAutorizado();
        if (blocos_ < blocos || distribuido_ < distribuido) revert Retrocesso();
        if (blocos_ > blocosPossiveis()) revert BlocosDemais();
        if (distribuido_ > emissaoAte(blocos_) + reciclado) revert AcimaDaCurva();
        blocos = blocos_;
        distribuido = distribuido_;
        raiz = raiz_;
        hashBloco = hashBloco_;
        unchecked { ++epoca; }
        emit Publicado(epoca, blocos_, distribuido_, raiz_, hashBloco_);
    }

    // ------------------------------------------------------------------ saque

    /// @notice Saca o GRAO minerado. Qualquer um pode chamar; o GRAO vai sempre para `conta`.
    /// @param total total acumulado da conta na última publicação
    function sacar(address conta, uint256 total, bytes32[] calldata prova) external {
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
    /// O contrato não impõe divisão nenhuma: o site que vende diz ao cliente qual usar e
    /// confere o evento `Pago` pelo número do pedido (`ref`). Pagamento que não seguir a
    /// divisão combinada simplesmente não é aceito pelo site.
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

    /// @notice Primeiro passo para passar o controle: o novo dono precisa chamar `aceitarDono`.
    /// Assim um endereço digitado errado não leva o controle embora (basta propor de novo).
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
