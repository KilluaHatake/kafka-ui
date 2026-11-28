package io.kafbat.ui.config;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.mock.http.server.reactive.MockServerHttpRequest;
import org.springframework.mock.web.server.MockServerWebExchange;
import org.springframework.web.server.WebFilterChain;
import reactor.core.publisher.Mono;

class CorsGlobalConfigurationTest {

  @Test
  void permitsSameOriginHost() {
    CorsGlobalConfiguration config = new CorsGlobalConfiguration("");
    MockServerHttpRequest req = MockServerHttpRequest.get("http://ec2-internal:8080/api/clusters")
        .header("Origin", "http://ec2-internal:8080")
        .header("Host", "ec2-internal:8080")
        .build();

    assertThat(config.isOriginAllowed("http://ec2-internal:8080", req)).isTrue();

    HttpHeaders headers = new HttpHeaders();
    config.fillCorsHeader(headers, req);
    assertThat(headers.getFirst("Access-Control-Allow-Origin")).isEqualTo("http://ec2-internal:8080");
    assertThat(headers.getFirst("Access-Control-Allow-Credentials")).isEqualTo("true");
    assertThat(headers.getValuesAsList(HttpHeaders.VARY)).contains(HttpHeaders.ORIGIN);
  }

  @Test
  void permitsConfiguredAllowedOrigins() {
    CorsGlobalConfiguration config =
        new CorsGlobalConfiguration("https://app.company.internal, http://localhost:3000");
    MockServerHttpRequest req = MockServerHttpRequest.get("http://ec2-internal:8080/api/clusters")
        .header("Origin", "https://app.company.internal")
        .build();

    assertThat(config.isOriginAllowed("https://app.company.internal", req)).isTrue();
    assertThat(config.isOriginAllowed("http://localhost:3000", req)).isTrue();

    HttpHeaders headers = new HttpHeaders();
    config.fillCorsHeader(headers, req);
    assertThat(headers.getFirst("Access-Control-Allow-Origin")).isEqualTo("https://app.company.internal");
  }

  @Test
  void rejectsUntrustedExternalOrigin() {
    CorsGlobalConfiguration config = new CorsGlobalConfiguration("https://trusted.corp");
    MockServerHttpRequest req = MockServerHttpRequest.get("http://ec2-internal:8080/api/clusters")
        .header("Origin", "https://evil-attacker.com")
        .header("Host", "ec2-internal:8080")
        .build();

    assertThat(config.isOriginAllowed("https://evil-attacker.com", req)).isFalse();

    HttpHeaders headers = new HttpHeaders();
    config.fillCorsHeader(headers, req);
    assertThat(headers.containsHeader("Access-Control-Allow-Origin")).isFalse();
    assertThat(headers.containsHeader("Access-Control-Allow-Credentials")).isFalse();
  }

  @Test
  void instancesDoNotShareAllowedOriginsState() {
    CorsGlobalConfiguration permissive = new CorsGlobalConfiguration("https://trusted.corp");
    CorsGlobalConfiguration restrictive = new CorsGlobalConfiguration("");
    MockServerHttpRequest req = MockServerHttpRequest.get("http://ec2-internal:8080/api/clusters")
        .header("Origin", "https://trusted.corp")
        .build();

    assertThat(permissive.isOriginAllowed("https://trusted.corp", req)).isTrue();
    assertThat(restrictive.isOriginAllowed("https://trusted.corp", req)).isFalse();
  }

  @Test
  void preflightOptionsForbiddenForDisallowedOrigin() {
    CorsGlobalConfiguration config = new CorsGlobalConfiguration("https://trusted.corp");
    MockServerHttpRequest req = MockServerHttpRequest.options("http://ec2-internal:8080/api/clusters")
        .header("Origin", "https://evil-attacker.com")
        .build();
    MockServerWebExchange exchange = MockServerWebExchange.from(req);
    WebFilterChain chain = ex -> Mono.empty();

    config.corsFilter().filter(exchange, chain).block();
    assertThat(exchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);
  }

  @Test
  void preflightOptionsOkForAllowedOrigin() {
    CorsGlobalConfiguration config = new CorsGlobalConfiguration("https://trusted.corp");
    MockServerHttpRequest req = MockServerHttpRequest.options("http://ec2-internal:8080/api/clusters")
        .header("Origin", "https://trusted.corp")
        .build();
    MockServerWebExchange exchange = MockServerWebExchange.from(req);
    WebFilterChain chain = ex -> Mono.empty();

    config.corsFilter().filter(exchange, chain).block();
    assertThat(exchange.getResponse().getStatusCode()).isEqualTo(HttpStatus.OK);
    assertThat(exchange.getResponse().getHeaders().getFirst("Access-Control-Allow-Origin"))
        .isEqualTo("https://trusted.corp");
  }
}
