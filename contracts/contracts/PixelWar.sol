// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {IAgentStrategy} from "./agents/IAgentStrategy.sol";

/// @title Kayseri Pixel War
/// @notice 128×128 Kayseri haritasında 4 takımın toprak savaşı. Her hamle bir işlem.
/// Kurallar istemcideki web/src/game/rules.ts ile birebir aynıdır.
/// Tur bitince kazanan takımın her oyuncusu zincirde üretilen bir kupa NFT'si basabilir.
contract PixelWar is ERC721 {
    using Strings for uint256;
    uint256 internal constant N = 128;
    uint256 internal constant CELLS = N * N;
    uint256 public constant MAX_BATCH = 32;
    uint256 public constant BASE_R = 2;
    uint256 public constant SPAWN_R = 2;
    // 1 asker = 100 birim. Böylece 2,54 maliyet ve 4,8/sn üretim tam hesaplanır.
    uint256 public constant INK_UNIT = 100;
    uint256 public constant INK_BASE = 4000; // depo tabanı
    uint256 public constant INK_RATE = 400; // saniyede gelen asker tabanı
    uint256 internal constant COST_EMPTY = 100;
    uint256 internal constant COST_ENEMY = 200;

    struct Player {
        uint32 round; // en son oynadığı tur
        uint8 team1; // takım + 1 (0 = yok)
        uint16 spawn1; // doğma merkezi + 1 (0 = doğmadı)
        uint8 emptyCount; // Yağlama, doğma hariç
        uint32 ink; // son kayıttaki asker
        uint64 at; // son kayıt zamanı
    }

    address public host;
    uint256[64] private mask; // bit i = hücre i oynanabilir
    uint16[4] public bases; // takım üslerinin merkezleri

    uint32 public round;
    uint64 public roundEnd; // 0 = süresiz
    uint32[4] public teamCells; // üs dışı hücre sayısı (bu tur)
    uint256 public roundStartBlock;
    uint32 public roundPlayers;

    /// hücre değeri: (tur etiketi << 8) | takım+1. Etiket tutmayan hücre boştur: yeni tur O(1).
    uint16[16384] private cells;
    mapping(address => Player) public players;
    mapping(address => string) public nameOf;

    // ------------------------------------------------------------ kupa (NFT)
    struct Trophy {
        uint32 round;
        uint8 team;
        uint32 cells; // takımın tur sonundaki toprağı
        uint32 players; // turdaki oyuncu sayısı
        uint96 prize; // kazanan oyuncu başına havuzdan düşen pay (wei)
    }

    /// tur => kazanan takım + 1 (0 = henüz ilan edilmedi)
    mapping(uint32 => uint8) public winnerOf;
    mapping(uint32 => Trophy) private finals;
    mapping(uint32 => mapping(address => bool)) public claimed;
    mapping(uint256 => Trophy) public trophies;
    uint256 public totalSupply;

    // ------------------------------------------------------------ giriş ücreti ve ödül havuzu
    /// Turda ilk doğuşta ödenir; tamamı tur havuzuna girer. Havuz kazanan takımın oyuncularına eşit bölünür,
    /// payı kupa basılırken ödenir. Kazanan takımda insan oyuncu yoksa havuz bir sonraki tura devreder.
    uint256 public entryFee = 0.01 ether;
    mapping(uint32 => uint256) public pot;
    mapping(uint32 => uint32[4]) private entrants;
    uint256 public carry;

    // ------------------------------------------------------------ ajanlar
    /// Herkes bir strateji kontratı yazıp bir takıma ajan olarak bağlayabilir.
    /// Ajanlar üsten yola çıkar, insanlarla aynı kurallarla (bitişiklik, asker) boyar.
    struct Agent {
        address strategy;
        uint8 team;
        uint16 head; // ajanın başı: her zaman kendi takımının hücresi
        uint8 lastDir;
        bool off;
        address owner;
    }

    uint256 public constant MAX_AGENTS = 12;
    uint256 public constant AGENT_STEPS = 6; // bir adımda en çok ilerleme
    uint256 public constant AGENT_GAS = 40_000; // strateji çağrısı başına gas
    Agent[] public agents;

    event Painted(address indexed player, uint8 team, uint32 indexed round, uint16[] cells);
    event Spawned(address indexed player, uint8 team, uint32 indexed round, uint16 center);
    event RoundStarted(uint32 indexed round, uint64 endsAt);
    event Named(address indexed player, string name);
    event Pinged(address indexed player, uint8 team, uint16 cell, uint8 kind);
    event RoundFinalized(uint32 indexed round, uint8 team, uint32 cells);
    event TrophyClaimed(address indexed player, uint32 indexed round, uint256 tokenId);
    event AgentDeployed(uint256 indexed id, address indexed owner, address strategy, uint8 team, string name);

    error NotHost();
    error BadTeam();
    error BadBatch();
    error BadCell();
    error BadName();
    error RoundOver();
    error WrongTeam();
    error AlreadySpawned();
    error Occupied();
    error NotPlaying();
    error RoundNotOver();
    error AlreadyFinal();
    error NotWinner();
    error AlreadyClaimed();
    error BadAgent();
    error TooManyAgents();
    error WrongFee();
    error PayFailed();
    event EntryPaid(address indexed player, uint32 indexed round, uint8 team, uint256 amount);

    constructor(uint256[64] memory mask_, uint16[4] memory bases_) ERC721("Kayseri Pixel War Kupasi", "PWKUPA") {
        host = msg.sender;
        mask = mask_;
        bases = bases_;
        round = 1;
        roundStartBlock = block.number;
        emit RoundStarted(1, 0);
    }

    // ------------------------------------------------------------ tur

    function startRound(uint64 duration) external {
        if (msg.sender != host) revert NotHost();
        round += 1;
        roundEnd = duration == 0 ? 0 : uint64(block.timestamp) + duration;
        delete teamCells;
        roundPlayers = 0;
        roundStartBlock = block.number;
        pot[round] = carry;
        carry = 0;
        emit RoundStarted(round, roundEnd);
    }

    /// Süresi biten turun kazananını ilan eder. Puan (ilçe, simge ve hedef bonusları) zincir dışında
    /// hesaplandığı için kazananı host yazar; kontrat sadece biten tura ve bir kez izin verir.
    function finalize(uint32 r, uint8 team) external {
        if (msg.sender != host) revert NotHost();
        if (team >= 4) revert BadTeam();
        if (r != round || roundEnd == 0 || block.timestamp < roundEnd) revert RoundNotOver();
        if (winnerOf[r] != 0) revert AlreadyFinal();
        winnerOf[r] = team + 1;
        uint32 winners = entrants[r][team];
        uint256 share;
        if (winners == 0) {
            carry += pot[r];
            pot[r] = 0;
        } else {
            share = pot[r] / winners;
        }
        finals[r] = Trophy({round: r, team: team, cells: teamCells[team], players: roundPlayers, prize: uint96(share)});
        emit RoundFinalized(r, team, teamCells[team]);
    }

    /// Kazanan takımda oynadıysan kupanı bas (tur başına bir kez). Yeni turda oynamaya başlamadan önce çağrılmalı.
    function claimTrophy() external returns (uint256 id) {
        Player memory p = players[msg.sender];
        if (p.round == 0 || winnerOf[p.round] == 0 || winnerOf[p.round] != p.team1) revert NotWinner();
        if (claimed[p.round][msg.sender]) revert AlreadyClaimed();
        claimed[p.round][msg.sender] = true;
        id = ++totalSupply;
        trophies[id] = finals[p.round];
        _mint(msg.sender, id);
        emit TrophyClaimed(msg.sender, p.round, id);
        uint256 prize = finals[p.round].prize;
        if (prize > 0) {
            (bool ok,) = payable(msg.sender).call{value: prize}("");
            if (!ok) revert PayFailed();
        }
    }

    /// Görsel ve bilgiler tamamen zincirde: base64 JSON içinde SVG
    function tokenURI(uint256 id) public view override returns (string memory) {
        _requireOwned(id);
        Trophy memory t = trophies[id];
        string[4] memory names = ["Pastirma", "Manti", "Erciyes", "Yaglama"];
        string[4] memory colors = ["#e0464e", "#f2b632", "#3d9df2", "#38c98a"];
        string memory svg = string.concat(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><rect width="400" height="400" fill="#120d24"/>',
            '<rect x="20" y="20" width="360" height="360" rx="24" fill="none" stroke="', colors[t.team], '" stroke-width="6"/>',
            '<text x="200" y="80" fill="#b9a8ff" font-family="monospace" font-size="20" text-anchor="middle">KAYSERI PIXEL WAR</text>',
            '<text x="200" y="170" font-size="80" text-anchor="middle">&#127942;</text>',
            '<text x="200" y="240" fill="', colors[t.team], '" font-family="monospace" font-size="40" font-weight="bold" text-anchor="middle">', names[t.team], '</text>',
            string.concat(
                '<text x="200" y="290" fill="#fff" font-family="monospace" font-size="20" text-anchor="middle">Tur ', uint256(t.round).toString(), ' kazanani</text>',
                '<text x="200" y="330" fill="#8f86b3" font-family="monospace" font-size="16" text-anchor="middle">', uint256(t.cells).toString(), ' piksel / ', uint256(t.players).toString(), ' oyuncu / Monad</text>',
                '<text x="200" y="360" fill="#ffd877" font-family="monospace" font-size="16" text-anchor="middle">Odul: ', _mon(t.prize), ' MON</text></svg>'
            )
        );
        string memory json = string.concat(
            '{"name":"Kayseri Pixel War Kupasi #', id.toString(), '","description":"Monad Blitz Kayseri: turu kazanan takimin oyuncusuna verilir.","attributes":[',
            '{"trait_type":"Takim","value":"', names[t.team], '"},{"trait_type":"Tur","value":', uint256(t.round).toString(),
            '},{"trait_type":"Piksel","value":', uint256(t.cells).toString(), '},{"trait_type":"Odul (MON)","value":"', _mon(t.prize), '"}],"image":"data:image/svg+xml;base64,', Base64.encode(bytes(svg)), '"}'
        );
        return string.concat("data:application/json;base64,", Base64.encode(bytes(json)));
    }

    /// Strateji kontratını bir takıma ajan olarak bağla (herkes çağırabilir)
    function deployAgent(address strategy, uint8 team, string calldata name) external returns (uint256 id) {
        if (team >= 4) revert BadTeam();
        if (strategy.code.length == 0) revert BadAgent();
        if (agents.length >= MAX_AGENTS) revert TooManyAgents();
        uint256 len = bytes(name).length;
        if (len == 0 || len > 24) revert BadName();
        id = agents.length;
        agents.push(Agent({strategy: strategy, team: team, head: bases[team], lastDir: 4, off: false, owner: msg.sender}));
        address a = agentAddress(id);
        nameOf[a] = name;
        emit Named(a, name);
        emit AgentDeployed(id, msg.sender, strategy, team, name);
    }

    /// Kötü davranan ajanı host durdurur
    function setAgentOff(uint256 id, bool off) external {
        if (msg.sender != host) revert NotHost();
        agents[id].off = off;
    }

    function agentCount() external view returns (uint256) {
        return agents.length;
    }

    /// Ajanın oyundaki adresi (olaylarda oyuncu olarak görünür)
    function agentAddress(uint256 id) public pure returns (address) {
        return address(uint160(uint256(keccak256(abi.encode("pixelwar-agent", id)))));
    }

    /// Bütün ajanları bir adım yürütür. Herkes çağırabilir; tur bitince durur.
    function stepAgents() external {
        if (roundEnd != 0 && block.timestamp >= roundEnd) revert RoundOver();
        uint256 n = agents.length;
        for (uint256 i = 0; i < n; i++) {
            if (!agents[i].off) _stepAgent(i);
        }
    }

    function _stepAgent(uint256 id) internal {
        Agent memory ag = agents[id];
        address who = agentAddress(id);
        uint8 team = ag.team;
        uint8 t1 = team + 1;
        uint8 tag = uint8(round);
        Player memory p = players[who];
        if (p.round != round) {
            (uint256 max,) = inkCap(team);
            p = Player({emptyCount: 0, round: round, team1: t1, spawn1: 0, ink: uint32(max), at: uint64(block.timestamp)});
            ag.head = bases[team];
            ag.lastDir = 4;
        }
        if (_owner(ag.head, tag) != t1) { ag.head = bases[team]; ag.lastDir = 4; } // başı ele geçirildiyse üsse dön
        uint256 ink = _inkNow(p, team);
        uint256 head = ag.head;
        uint16[] memory got = new uint16[](AGENT_STEPS);
        uint256 n;
        for (uint256 k = 0; k < AGENT_STEPS; k++) {
            uint8[4] memory around = _around(head, tag, t1);
            uint8 dir;
            try IAgentStrategy(ag.strategy).step{gas: AGENT_GAS}(uint16(head), team, around, ag.lastDir, uint256(keccak256(abi.encode(block.prevrandao, id, k, block.number)))) returns (uint8 d) {
                dir = d;
            } catch {
                break;
            }
            if (dir >= 4 || around[dir] >= 254) break;
            uint256 next = _step(head, dir);
            uint8 prev = around[dir];
            if (prev != t1) {
                uint256 cost = _cost(prev);
                if (ink < cost) break;
                ink = _pay(p, prev, ink, cost);
                cells[next] = (uint16(tag) << 8) | t1;
                if (prev != 0) teamCells[prev - 1] -= 1;
                teamCells[team] += 1;
                got[n++] = uint16(next);
            }
            head = next;
            ag.lastDir = dir;
        }
        assembly { mstore(got, n) }
        p.ink = uint32(ink);
        p.at = uint64(block.timestamp);
        players[who] = p;
        ag.head = uint16(head);
        agents[id] = ag;
        if (n > 0) emit Painted(who, team, round, got);
    }

    /// Bir hücrenin dört komşusu: 0 boş, takım+1, 254 rakip üs, 255 harita dışı
    function _around(uint256 c, uint8 tag, uint8 t1) internal view returns (uint8[4] memory a) {
        uint256 x = c % N;
        a[0] = c >= N ? _cellCode(c - N, tag, t1) : 255;
        a[1] = x < N - 1 ? _cellCode(c + 1, tag, t1) : 255;
        a[2] = c + N < CELLS ? _cellCode(c + N, tag, t1) : 255;
        a[3] = x > 0 ? _cellCode(c - 1, tag, t1) : 255;
    }

    function _cellCode(uint256 c, uint8 tag, uint8 t1) internal view returns (uint8) {
        if (!_playable(c)) return 255;
        uint8 b = _baseTeam(c);
        if (b != 0) return b == t1 ? t1 : 254; // kendi üssü kendi toprağı, rakip üs geçilmez
        uint16 v = cells[c];
        return uint8(v >> 8) == tag ? uint8(v) : 0;
    }

    function _step(uint256 c, uint8 dir) internal pure returns (uint256) {
        if (dir == 0) return c - N;
        if (dir == 1) return c + 1;
        if (dir == 2) return c + N;
        return c - 1;
    }

    /// Host giriş ücretini değiştirir (0 = ücretsiz). Başlamış turda girenleri etkilemez.
    function setEntryFee(uint256 fee) external {
        if (msg.sender != host) revert NotHost();
        entryFee = fee;
    }

    /// Kazanan oyuncu başına havuz payı (tur ilan edilmeden önce anlık tahmin)
    function prizeOf(uint32 r) external view returns (uint256 total, uint256 perWinner, uint32[4] memory teams) {
        teams = entrants[r];
        total = pot[r];
        uint8 w = winnerOf[r];
        perWinner = w == 0 ? 0 : finals[r].prize;
    }

    function setHost(address h) external {
        if (msg.sender != host) revert NotHost();
        host = h;
    }

    // ------------------------------------------------------------ oyuncu

    /// Turda bir kez: boş bir yere 13 hücrelik elmas toprak (bedava)
    function spawn(uint8 team, uint16 center) external payable {
        Player memory p = _enter(team);
        if (p.spawn1 != 0) revert AlreadySpawned();
        if (center >= CELLS || !_playable(center) || _baseTeam(center) != 0) revert BadCell();
        uint8 tag = uint8(round);
        if (_owner(center, tag) != 0) revert Occupied();

        uint8 t1 = team + 1;
        uint256 cx = center % N;
        uint256 cy = center / N;
        uint16[] memory got = new uint16[](13);
        uint256 n;
        for (uint256 dy = 0; dy <= 2 * SPAWN_R; dy++) {
            for (uint256 dx = 0; dx <= 2 * SPAWN_R; dx++) {
                if (_dist(dx, SPAWN_R) + _dist(dy, SPAWN_R) > SPAWN_R) continue;
                if (cx + dx < SPAWN_R || cy + dy < SPAWN_R) continue;
                uint256 x = cx + dx - SPAWN_R;
                uint256 y = cy + dy - SPAWN_R;
                if (x >= N || y >= N) continue;
                uint256 c = y * N + x;
                if (!_playable(c) || _baseTeam(c) != 0 || _owner(c, tag) != 0) continue;
                cells[c] = (uint16(tag) << 8) | t1;
                got[n++] = uint16(c);
            }
        }
        assembly { mstore(got, n) }
        teamCells[team] += uint32(n);
        p.spawn1 = center + 1;
        players[msg.sender] = p;
        emit Spawned(msg.sender, team, round, center);
        emit Painted(msg.sender, team, round, got);
    }

    /// Hücreleri sırayla boyar. Kural dışı ya da asker yetmeyen hücre atlanır, işlem geri dönmez.
    function paint(uint8 team, uint16[] calldata list) external payable {
        if (list.length == 0 || list.length > MAX_BATCH) revert BadBatch();
        Player memory p = _enter(team);
        uint8 t1 = team + 1;
        uint8 tag = uint8(round);
        uint256 ink = _inkNow(p, team);

        uint16[] memory got = new uint16[](list.length);
        uint256 n;
        for (uint256 i = 0; i < list.length; i++) {
            uint256 c = list[i];
            if (c >= CELLS || !_playable(c) || _baseTeam(c) != 0) continue;
            uint8 prev = _owner(c, tag);
            if (prev == t1) continue;
            uint256 cost = _cost(prev);
            if (ink < cost || !_touches(c, t1, tag)) continue;
            ink = _pay(p, prev, ink, cost);
            cells[c] = (uint16(tag) << 8) | t1;
            if (prev != 0) teamCells[prev - 1] -= 1;
            teamCells[team] += 1;
            got[n++] = uint16(c);
        }
        assembly { mstore(got, n) }
        p.ink = uint32(ink);
        p.at = uint64(block.timestamp);
        players[msg.sender] = p;
        emit Painted(msg.sender, team, round, got);
    }

    /// Takım arkadaşlarına harita üstünde işaret (0 = buraya gel, 1 = saldırıyorum)
    function ping(uint16 cell, uint8 kind) external {
        Player memory p = players[msg.sender];
        if (p.round != round || p.team1 == 0) revert NotPlaying();
        if (cell >= CELLS || !_playable(cell)) revert BadCell();
        emit Pinged(msg.sender, p.team1 - 1, cell, kind);
    }

    function setName(string calldata name) external {
        uint256 len = bytes(name).length;
        if (len == 0 || len > 24) revert BadName();
        nameOf[msg.sender] = name;
        emit Named(msg.sender, name);
    }

    // ------------------------------------------------------------ okuma

    /// Haritanın tamamı: bayt i = hücre i'nin sahibi takım+1 (üsler dahil)
    function snapshot() external view returns (bytes memory out) {
        out = new bytes(CELLS);
        uint8 tag = uint8(round);
        uint256 base;
        assembly { base := cells.slot }
        for (uint256 s = 0; s < CELLS / 16; s++) {
            uint256 word;
            assembly { word := sload(add(base, s)) }
            if (word == 0) continue;
            for (uint256 k = 0; k < 16; k++) {
                uint256 v = (word >> (k * 16)) & 0xffff;
                if (v != 0 && uint8(v >> 8) == tag) out[s * 16 + k] = bytes1(uint8(v));
            }
        }
        for (uint256 t = 0; t < 4; t++) {
            uint256 bx = bases[t] % N;
            uint256 by = bases[t] / N;
            for (uint256 y = by - BASE_R; y <= by + BASE_R; y++) {
                for (uint256 x = bx - BASE_R; x <= bx + BASE_R; x++) out[y * N + x] = bytes1(uint8(t + 1));
            }
        }
    }

    function cellOwner(uint16 cell) external view returns (uint8) {
        return _owner(cell, uint8(round));
    }

    /// Oyuncunun şu anki askeri ve takımının depo/dolum değerleri
    function inkOf(address who) external view returns (uint256 ink, uint256 max, uint256 rate) {
        Player memory p = players[who];
        if (p.team1 == 0 || p.round != round) return (INK_BASE, INK_BASE, INK_RATE);
        (max, rate) = inkCap(p.team1 - 1);
        ink = _inkNow(p, p.team1 - 1);
    }

    /// Toprak ekonomisi: her 50 hücre depoya +1 (en çok +80), her 500 hücre dolum hızına +1 (en çok +4)
    function inkCap(uint8 team) public view returns (uint256 max, uint256 rate) {
        uint256 owned = teamCells[team];
        max = INK_BASE + INK_UNIT * _min(80, owned / 50);
        rate = INK_RATE + INK_UNIT * _min(4, owned / 500);
        if (team == 0) rate = rate * 120 / 100;
        if (team == 1) max = max * 135 / 100;
    }

    function teamOf(address who) external view returns (uint8) {
        Player memory p = players[who];
        return p.round == round ? p.team1 : 0;
    }

    function isPlayable(uint16 cell) external view returns (bool) {
        return cell < CELLS && _playable(cell);
    }

    // ------------------------------------------------------------ iç

    /// Turu kontrol eder, oyuncuyu bu tura kaydeder ve takım kilidini uygular
    function _enter(uint8 team) internal returns (Player memory p) {
        if (team >= 4) revert BadTeam();
        if (roundEnd != 0 && block.timestamp >= roundEnd) revert RoundOver();
        p = players[msg.sender];
        if (p.round != round || p.team1 == 0) {
            (uint256 max,) = inkCap(team);
            p = Player({emptyCount: 0, round: round, team1: team + 1, spawn1: 0, ink: uint32(max), at: uint64(block.timestamp)});
            roundPlayers += 1;
            if (msg.value != entryFee) revert WrongFee();
            if (msg.value > 0) {
                pot[round] += msg.value;
                emit EntryPaid(msg.sender, round, team, msg.value);
            }
            entrants[round][team] += 1;
        } else {
            if (msg.value != 0) revert WrongFee();
            if (p.team1 != team + 1) revert WrongTeam();
        }
    }

    function _cost(uint8 prev) internal pure returns (uint256) {
        if (prev == 0) return COST_EMPTY;
        return prev == 3 ? COST_ENEMY * 127 / 100 : COST_ENEMY;
    }

    // Internal memory references retain progress between steps in this batch.
    function _pay(Player memory p, uint8 prev, uint256 ink, uint256 cost) internal pure returns (uint256) {
        if (p.team1 == 4 && prev == 0 && ++p.emptyCount == 7) {
            p.emptyCount = 0;
            return ink;
        }
        return ink - cost;
    }

    function _inkNow(Player memory p, uint8 team) internal view returns (uint256) {
        (uint256 max, uint256 rate) = inkCap(team);
        uint256 ink = uint256(p.ink) + rate * (block.timestamp - p.at);
        return ink > max ? max : ink;
    }

    function _playable(uint256 c) internal view returns (bool) {
        return (mask[c >> 8] >> (c & 255)) & 1 == 1;
    }

    function _baseTeam(uint256 c) internal view returns (uint8) {
        uint256 x = c % N;
        uint256 y = c / N;
        for (uint256 t = 0; t < 4; t++) {
            uint256 b = bases[t];
            if (_dist(x, b % N) <= BASE_R && _dist(y, b / N) <= BASE_R) return uint8(t + 1);
        }
        return 0;
    }

    function _owner(uint256 c, uint8 tag) internal view returns (uint8) {
        uint8 b = _baseTeam(c);
        if (b != 0) return b;
        uint16 v = cells[c];
        return uint8(v >> 8) == tag ? uint8(v) : 0;
    }

    /// 4 yönden biri takımın toprağı (ya da üssü) mu
    function _touches(uint256 c, uint8 t1, uint8 tag) internal view returns (bool) {
        uint256 x = c % N;
        if (x > 0 && _owner(c - 1, tag) == t1) return true;
        if (x < N - 1 && _owner(c + 1, tag) == t1) return true;
        if (c >= N && _owner(c - N, tag) == t1) return true;
        if (c + N < CELLS && _owner(c + N, tag) == t1) return true;
        return false;
    }

    /// wei -> "0.0125" biçimi (4 ondalık)
    function _mon(uint256 wei_) internal pure returns (string memory) {
        uint256 f = (wei_ % 1 ether) / 1e14;
        string memory d = f.toString();
        while (bytes(d).length < 4) d = string.concat("0", d);
        return string.concat((wei_ / 1 ether).toString(), ".", d);
    }

    function _dist(uint256 a, uint256 b) internal pure returns (uint256) {
        return a > b ? a - b : b - a;
    }

    function _min(uint256 a, uint256 b) internal pure returns (uint256) {
        return a < b ? a : b;
    }
}
