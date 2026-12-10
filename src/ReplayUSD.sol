// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice Play money for the monsoon replay only. Anyone can mint, it has no value, and the live pool never
///         touches it (the live pool runs on real tUSD8). It exists so the replay can run at full size without
///         draining the 1 tUSD8/day faucet.
contract ReplayUSD is ERC20 {
    constructor() ERC20("RainCheck Replay USD (no value)", "rpUSD") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}
