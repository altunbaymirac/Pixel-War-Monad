// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IAgentStrategy} from "./IAgentStrategy.sol";

/// @notice Ağırlıklı açgözlü strateji: her komşuya puan verir, en yükseğe gider.
/// Ağırlıklar karakteri belirler: Akıncı rakibe, Çiftçi boş toprağa, Gezgin ileri gitmeye düşkün.
contract GreedyStrategy is IAgentStrategy {
    uint8 public immutable wEmpty;
    uint8 public immutable wEnemy;
    uint8 public immutable wOwn;
    uint8 public immutable wForward; // aynı yönde devam etme isteği

    constructor(uint8 empty_, uint8 enemy_, uint8 own_, uint8 forward_) {
        wEmpty = empty_;
        wEnemy = enemy_;
        wOwn = own_;
        wForward = forward_;
    }

    function step(uint16, uint8 team, uint8[4] calldata around, uint8 lastDir, uint256 seed) external view returns (uint8 best) {
        best = 4;
        uint256 top;
        for (uint8 d = 0; d < 4; d++) {
            uint8 v = around[d];
            if (v >= 254) continue; // harita dışı ya da rakip üs
            if (lastDir < 4 && d == (lastDir + 2) % 4) continue; // geri dönme
            uint256 s = v == 0 ? wEmpty : v == team + 1 ? wOwn : wEnemy;
            if (d == lastDir) s += wForward;
            s = s * 16 + ((seed >> (d * 8)) & 15); // eşitlikte rastgele
            if (s > top) { top = s; best = d; }
        }
    }
}
